const $=s=>document.querySelector(s);
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// ts_headline marca las coincidencias con <b>. Se escapa todo y se devuelven solo esas.
const excerpt=s=>esc(s).replace(/&lt;b&gt;/g,'<b>').replace(/&lt;\/b&gt;/g,'</b>');

const state={query:'',period:'',type:'',mode:'materias'};
let files=[],groups=[],hits=null;   // hits: resultado de la busqueda full-text, o null si no hay busqueda

/* ---------- sesion ---------- */

const STORE='materia.session';
let session=null,refreshTimer=null;

const stored=()=>{try{return JSON.parse(localStorage.getItem(STORE)||'null')}catch{return null}};

function saveSession(s){
  const expires_at=Date.now()+(Number(s.expires_in)||3600)*1000;
  session={...s,expires_at};
  // Se guarda tambien el access_token: Supabase invalida el refresh_token al usarlo,
  // asi que renovar en cada carga de pagina expulsaba al usuario.
  try{localStorage.setItem(STORE,JSON.stringify({access_token:s.access_token,refresh_token:s.refresh_token,expires_at}))}catch{}
  scheduleRefresh(expires_at);
}

function scheduleRefresh(expires_at){
  clearTimeout(refreshTimer);
  // Un minuto antes de vencer, con piso de 30 s para no entrar en bucle.
  refreshTimer=setTimeout(()=>refresh().catch(()=>signOut('Se cerró la sesión por seguridad. Entrá de nuevo.')),
    Math.max(expires_at-Date.now()-60000,30000));
}

// Reusa el access_token guardado mientras siga vigente; solo renueva si esta por vencer.
async function restore(){
  const s=stored();
  if(!s?.refresh_token)throw Error('sin sesion guardada');
  if(s.access_token&&s.expires_at-Date.now()>60000){
    session={access_token:s.access_token,refresh_token:s.refresh_token,expires_at:s.expires_at};
    scheduleRefresh(s.expires_at);
    return session;
  }
  return refresh();
}

async function token(body){
  const grant=body.refresh_token?'refresh_token':'password';
  const r=await fetch(`${CONFIG.url}/auth/v1/token?grant_type=${grant}`,{
    method:'POST',headers:{apikey:CONFIG.key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(data.error_description||data.msg||`Error ${r.status}`),{status:r.status});
  saveSession(data);
  return data;
}

const signIn=(email,password)=>token({email,password});

async function refresh(){
  const s=stored();
  if(!s?.refresh_token)throw Error('sin sesion guardada');
  return token({refresh_token:s.refresh_token});
}

function signOut(msg){
  session=null;clearTimeout(refreshTimer);
  try{localStorage.removeItem(STORE)}catch{}
  files=[];groups=[];hits=null;signed.clear();
  $('#signout').hidden=true;
  showGate(msg);
}

/* ---------- datos ---------- */

async function api(path,options={}){
  if(!session)throw Error('sin sesion');
  const call=()=>fetch(CONFIG.url+path,{...options,headers:{
    apikey:CONFIG.key,authorization:`Bearer ${session.access_token}`,
    'Content-Type':'application/json',...options.headers}});
  let r=await call();
  if(r.status===401){await refresh();r=await call();}   // token vencido: se renueva y se reintenta una vez
  if(!r.ok)throw Object.assign(Error(await r.text()),{status:r.status});
  return r.json();
}

const COLUMNS='id,name,source_path,folder,extension,byte_size,page_count,readable_page_count,extraction_status,summary,storage_path';

async function loadDocuments(){
  const rows=await api(`/rest/v1/documents?select=${COLUMNS}&order=name.asc&limit=2000`);
  files=rows.map(d=>({id:d.id,name:d.name,path:d.source_path,folder:d.folder,extension:d.extension,
    bytes:d.byte_size,pages:d.page_count,textPages:d.readable_page_count,
    status:d.extraction_status,intro:d.summary||'',stored:d.storage_path||null}));
}

const searchLibrary=q=>api('/rest/v1/rpc/search_private_library',
  {method:'POST',body:JSON.stringify({query_text:q,result_limit:100})});

async function loadPages(id,total){
  const rows=await api(`/rest/v1/document_chunks?document_id=eq.${encodeURIComponent(id)}`+
    `&select=page_number,part_number,content&order=page_number.asc,part_number.asc&limit=5000`);
  // Los fragmentos vacios no se sincronizaron: se reconstruyen las paginas y se rellenan los huecos.
  const byPage=new Map();
  for(const c of rows)byPage.set(c.page_number,(byPage.get(c.page_number)??'')+c.content);
  const last=rows.length?Math.max(...byPage.keys()):0;
  return Array.from({length:Math.max(total||0,last)},(_,i)=>byPage.get(i+1)??'');
}

/* ---------- archivos originales ---------- */

// Los originales viven en el bucket privado "materials". Para abrirlos o bajarlos se piden
// enlaces firmados, que vencen solos; se firman todos los de una materia en una sola llamada.
const SIGN_SECONDS=3*3600;
const signed=new Map();   // storage_path -> {url, expires}

async function signPaths(paths){
  const missing=paths.filter(p=>!(signed.get(p)?.expires>Date.now()+60000));
  if(missing.length){
    const rows=await api('/storage/v1/object/sign/materials',{method:'POST',body:JSON.stringify({expiresIn:SIGN_SECONDS,paths:missing})});
    for(const r of rows)if(r.signedURL)signed.set(r.path,{url:`${CONFIG.url}/storage/v1${r.signedURL}`,expires:Date.now()+SIGN_SECONDS*1000});
  }
  return new Map(paths.filter(p=>signed.has(p)).map(p=>[p,signed.get(p).url]));
}

const downloadUrl=(url,name)=>`${url}&download=${encodeURIComponent(name)}`;
const size=b=>b>=1e6?`${(b/1e6).toLocaleString('es-AR',{maximumFractionDigits:1})} MB`:`${Math.max(1,Math.round(b/1e3))} KB`;

// Los botones se dibujan apagados y se encienden cuando llegan las firmas.
async function linkOriginals(g){
  const stored=g.files.filter(f=>f.stored);
  let urls=new Map();
  try{urls=await signPaths(stored.map(f=>f.stored))}catch{}
  if($('#detail-title')?.dataset.group!==g.id)return;   // mientras tanto se abrio otra materia
  for(const f of g.files){
    const url=f.stored&&urls.get(f.stored);
    $('#detail-content').querySelectorAll(`[data-original="${f.id}"]`).forEach(a=>{
      if(!url){a.replaceWith(Object.assign(document.createElement('span'),a.classList.contains('excerpt-page')?{className:'excerpt-src',textContent:a.textContent.replace(' ↗','')}:{className:'file-missing',textContent:'Solo en tu PC'}));return;}
      a.href=a.dataset.kind==='download'?downloadUrl(url,f.name):url+(a.dataset.page?`#page=${a.dataset.page}`:'');
      a.removeAttribute('aria-disabled');
    });
  }
  const zip=$('#zip-all');
  if(zip){
    zip.disabled=!urls.size;
    zip.querySelector('small').textContent=urls.size?`${urls.size} ${urls.size===1?'archivo':'archivos'} · ${size(stored.filter(f=>urls.has(f.stored)).reduce((n,f)=>n+f.bytes,0))}`:'No disponible en la nube';
  }
}

let jszip=null;
const loadJSZip=()=>jszip??=new Promise((ok,fail)=>{
  const s=document.createElement('script');
  s.src='https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  s.onload=()=>ok(window.JSZip);
  s.onerror=()=>{jszip=null;s.remove();fail(Error('No se pudo cargar el compresor. Revisá tu conexión.'))};
  document.head.append(s);
});

// Baja todos los originales de la materia y los entrega en un solo ZIP, sin recomprimir:
// los PDF y Office ya vienen comprimidos y asi es mucho mas rapido.
async function downloadGroup(id){
  const g=groups.find(x=>x.id===id),button=$('#zip-all');
  if(!g||!button||button.dataset.busy)return;
  const label=button.querySelector('strong'),note=button.querySelector('small'),before=note.textContent;
  button.dataset.busy='1';button.disabled=true;
  try{
    const stored=g.files.filter(f=>f.stored);
    const [JSZip,urls]=await Promise.all([loadJSZip(),signPaths(stored.map(f=>f.stored))]);
    const zip=new JSZip();
    let done=0;
    for(const f of stored){
      const url=urls.get(f.stored);
      if(!url)continue;
      label.textContent=`Bajando ${++done} de ${urls.size}…`;
      const r=await fetch(url);
      if(!r.ok)throw Error(`No se pudo bajar ${f.name}`);
      zip.file(f.name,await r.blob(),{binary:true});
    }
    label.textContent='Armando el ZIP…';
    const blob=await zip.generateAsync({type:'blob',compression:'STORE'});
    const a=Object.assign(document.createElement('a'),{href:URL.createObjectURL(blob),download:`${g.name}.zip`});
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    label.textContent='Listo, revisá tus descargas';
  }catch(e){
    label.textContent='No se pudo descargar';note.textContent=e.message;
  }finally{
    delete button.dataset.busy;button.disabled=false;
    setTimeout(()=>{if(!button.dataset.busy){label.textContent='Descargar todo (ZIP)';note.textContent=before}},5000);
  }
}

/* ---------- agrupado y filtros ---------- */

const LOWER=new Set(['de','del','la','las','el','los','y','e','en','a','al','para','con','por','o','u']);
function title(s){
  return s.replace(/_+/g,' ').replace(/\s+-\s+/g,' · ').replace(/\.(?=\p{L})/gu,'. ').toLowerCase()
    .split(/(\s+)/).map((w,i)=>!w.trim()?w:/^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/.test(w)?w.toUpperCase():i&&LOWER.has(w)?w:w.replace(/\p{L}/u,c=>c.toUpperCase())).join('')
    .replace(/\bEfip\b/g,'EFIP').replace(/\bRh\b/g,'RH').replace(/\bMaketing\b/g,'Marketing');
}
function period(folder){return folder==='.'?'Material general':folder.split('/')[0];}
function subject(folder){if(folder==='.')return 'Material general y EFIP';return title(folder.split('/').at(-1));}

function makeGroups(){
  const map=new Map();
  for(const f of files){
    const key=f.folder||'.';
    if(!map.has(key))map.set(key,{id:key,name:subject(key),period:period(key),folder:key,files:[]});
    map.get(key).files.push(f);
  }
  groups=[...map.values()].map(g=>({...g,
    pages:g.files.reduce((n,f)=>n+f.pages,0),
    bytes:g.files.reduce((n,f)=>n+f.bytes,0)}));
}

function icon(g){const n=norm(g.name);if(/logistic|cadena|transporte|import|export/.test(n))return '⇄';if(/matem|estad|cuant|simul/.test(n))return 'σ';if(/marketing|econom/.test(n))return '◎';if(/legal|tribut/.test(n))return '§';if(/tecnol|informat/.test(n))return '</>';if(/practica|seminario|efip/.test(n))return '✓';return '▤';}
function colors(g){const n=norm(g.name);if(/logistic|cadena|transporte|operac/.test(n))return ['#e7f4ef','#37826d'];if(/matem|estad|cuant|simul|tecnol|informat/.test(n))return ['#eaf0ff','#3862ad'];if(/marketing|econom|contab|admin|emprend/.test(n))return ['#fff2df','#a17432'];return ['#f0ebfa','#805db1'];}

const KIND={PDF:'PDF',DOCX:'Word',PPTX:'PowerPoint'};
function formats(list){
  const count={};
  for(const f of list)count[f.extension]=(count[f.extension]??0)+1;
  return Object.entries(count).map(([k,n])=>`${n} ${KIND[k]??k}`).join(' · ');
}
const plural=(n,one,many)=>`${n.toLocaleString('es-AR')} ${n===1?one:many}`;

// Con busqueda activa manda el servidor: solo entran los documentos que devolvio la funcion
// full-text. Sin busqueda, el filtrado es local sobre nombre y resumen.
function matches(g){
  return g.files.filter(f=>{
    if(state.type&&f.extension!==state.type)return false;
    if(hits)return hits.has(f.id);
    const q=norm(state.query);
    return !q||norm(f.name+' '+f.intro).includes(q);
  });
}

function found(){
  return groups.map(g=>({...g,matching:matches(g)}))
    .filter(g=>g.matching.length&&(!state.period||g.period===state.period))
    .sort((a,b)=>{
      if(hits){   // primero las materias con mejor coincidencia
        const rank=x=>Math.max(...x.matching.map(f=>hits.get(f.id)?.rank??0));
        const d=rank(b)-rank(a);
        if(d)return d;
      }
      return a.name.localeCompare(b.name,'es');
    });
}

/* ---------- render ---------- */

function renderPeriods(){
  const all=[...new Set(groups.map(g=>g.period))].sort((a,b)=>a.localeCompare(b,'es'));
  $('#areas').innerHTML=[['','Todos los años'],...all.map(p=>[p,title(p)])].map(([v,l])=>
    `<button class="area-button ${state.period===v?'active':''}" aria-pressed="${state.period===v}" data-period="${esc(v)}">${esc(l)}<span>${groups.filter(g=>!v||g.period===v).reduce((n,g)=>n+g.files.length,0)}</span></button>`).join('');
}

function cardExcerpts(g){
  if(!hits)return '';
  const rows=g.matching.flatMap(f=>(hits.get(f.id)?.excerpts??[]).slice(0,1).map(e=>({...e,f})));
  if(!rows.length)return '';
  const place=(f,page)=>f.extension==='PDF'?` · página ${page}`:f.extension==='PPTX'?` · diapositiva ${page}`:'';
  return `<div class="excerpts">${rows.slice(0,2).map(e=>
    `<p class="excerpt">${excerpt(e.text)}<span class="excerpt-src">${esc(e.f.name)}${place(e.f,e.page)}</span></p>`).join('')}</div>`;
}

function render(){
  const list=found(),count=list.reduce((n,g)=>n+g.matching.length,0);
  $('#results-count').textContent=`${plural(list.length,'materia','materias')} · ${plural(count,'archivo','archivos')}`;
  $('#results-title').textContent=state.query?'Resultados en tus materiales':state.period?title(state.period):'Explorá tus materias';
  $('#reset').hidden=!state.query&&!state.period&&!state.type;
  $('#results').innerHTML=list.length?list.map(g=>{
    const [tint,ink]=colors(g);
    const total=g.matching.length===g.files.length?plural(g.files.length,'archivo','archivos'):`${g.matching.length} de ${plural(g.files.length,'archivo','archivos')}`;
    return `<article class="card" style="--tint:${tint};--ink:${ink}"><div class="card-top"><span class="subject-icon" aria-hidden="true">${esc(icon(g))}</span><span class="area-tag">${esc(title(g.period))}</span></div><h3>${esc(g.name)}</h3><p class="career">${total} · ${plural(g.pages,'página','páginas')}</p><p class="card-formats">${esc(formats(g.files))}</p>${cardExcerpts(g)}<button class="card-open" data-group="${esc(g.id)}">Ver y descargar materiales <span aria-hidden="true">↗</span></button></article>`;
  }).join(''):'<div class="empty"><h3>No encontramos ese contenido</h3><p>Probá con “stock”, “costos”, “exportación” o “estadística”.</p><button class="primary" data-clear>Ver todas las materias</button></div>';
  renderPeriods();
  return list;
}

// Donde cae cada fragmento: en un PDF es una pagina y se puede abrir justo ahi.
function excerptPlace(f,e){
  if(f.extension==='PDF'&&f.stored)return `<a class="excerpt-src excerpt-page" data-original="${esc(f.id)}" data-kind="open" data-page="${e.page}" target="_blank" rel="noopener" aria-disabled="true">página ${e.page} ↗</a>`;
  if(f.extension==='PDF')return `<span class="excerpt-src">página ${e.page}</span>`;
  if(f.extension==='PPTX')return `<span class="excerpt-src">diapositiva ${e.page}</span>`;
  return '';
}

function fileActions(f){
  if(!f.stored)return `<span class="file-missing">Solo en tu PC</span>${f.textPages?`<button class="read-file" data-file="${esc(f.id)}">Ver texto</button>`:''}`;
  const open=f.extension==='PDF'?`<a class="read-file main" data-original="${esc(f.id)}" data-kind="open" target="_blank" rel="noopener" aria-disabled="true">Abrir</a>`:'';
  return `${open}<a class="read-file${open?'':' main'}" data-original="${esc(f.id)}" data-kind="download" aria-disabled="true">Descargar</a>`;
}

function openGroup(id){
  const g=groups.find(x=>x.id===id);
  if(!g)return;
  const shown=matches(g);
  const inCloud=g.files.some(f=>f.stored);
  $('#detail-content').innerHTML=`<header class="detail-header"><span class="demo-badge">${esc(title(g.period))}</span><h2 id="detail-title" data-group="${esc(g.id)}">${esc(g.name)}</h2><span class="university">${plural(g.files.length,'archivo','archivos')} · ${plural(g.pages,'página','páginas')} · ${esc(formats(g.files))}</span>${inCloud?`<div class="detail-actions"><button class="zip-all" id="zip-all" data-zip="${esc(g.id)}" disabled><strong>Descargar todo (ZIP)</strong><small>Preparando…</small></button></div>`:''}</header><div class="library-detail"><h3>Archivos de la materia</h3><p class="result-note">${shown.length===g.files.length?'Los PDF se abren en una pestaña nueva; los Word y PowerPoint se descargan.':`${shown.length} de ${plural(g.files.length,'archivo','archivos')} coinciden con tu búsqueda`}</p><div class="document-list">${shown.map(f=>{
    const hitRows=hits?.get(f.id)?.excerpts??[];
    const details=[f.pages&&f.extension!=='DOCX'?plural(f.pages,f.extension==='PPTX'?'diapositiva':'página',f.extension==='PPTX'?'diapositivas':'páginas'):'',f.bytes?size(f.bytes):'',f.status==='no_text'?'<span class="file-status scan">Escaneado: el buscador no lee su contenido</span>':''].filter(Boolean).join(' · ');
    return `<article class="document-row"><div class="file-type">${esc(KIND[f.extension]??f.extension)}</div><div class="file-info"><h4>${esc(f.name)}</h4><p>${details}</p>${hitRows.length?`<div class="excerpts">${hitRows.slice(0,3).map(e=>`<p class="excerpt">${excerpt(e.text)}${excerptPlace(f,e)}</p>`).join('')}</div>`:''}</div><div class="file-actions">${fileActions(f)}</div></article>`;
  }).join('')}</div></div>`;
  if(!$('#detail').open)$('#detail').showModal();
  $('#detail').scrollTop=0;
  linkOriginals(g);
}

// Solo para archivos que no estan en la nube: muestra el texto que se pudo extraer.
async function openFile(id){
  const f=files.find(x=>x.id===id);
  if(!f)return;
  $('#reader-content').innerHTML=`<header class="detail-header"><h2 id="reader-title">${esc(f.name)}</h2><p>Cargando contenido…</p></header>`;
  if(!$('#reader').open)$('#reader').showModal();
  try{
    const pages=await loadPages(id,f.pages);
    $('#reader-content').innerHTML=`<header class="detail-header"><span class="demo-badge">${esc(f.extension)}</span><h2 id="reader-title">${esc(f.name)}</h2><p>Este archivo es muy pesado para la nube y está solo en tu PC. Acá ves el texto que se pudo extraer, sin imágenes ni tablas.</p></header><div class="reader-pages">${pages.map((p,i)=>`<section class="reader-page"><h3>Página ${i+1}</h3>${p.trim()?`<pre>${esc(p)}</pre>`:'<p class="no-text">Esta página no contiene texto extraíble.</p>'}</section>`).join('')}</div>`;
  }catch{
    $('#reader-content').innerHTML=`<header class="detail-header"><h2 id="reader-title">${esc(f.name)}</h2><p>No se pudo cargar este contenido. Revisá tu conexión y probá de nuevo.</p></header>`;
  }
}

/* ---------- busqueda ---------- */

let searchSeq=0,searchTimer=null;

// En "Resolver una tarea" se escribe una frase: se buscan sus palabras con O, no todas juntas,
// y el ranking sube las paginas que reunen mas de ellas.
const FILLER=new Set(['necesito','tengo','quiero','hacer','como','cómo','para','sobre','entre','donde','dónde','cuando','cuándo','porque','desde','hasta','este','esta','estos','estas','esto','algo','tiene','tienen','hay','puedo','debo','mejor','cual','cuál','cuales','qué','que']);
function toQuery(q){
  if(state.mode!=='trabajo')return q;
  const words=[...new Set(q.toLowerCase().match(/[\p{L}\d]{3,}/gu)??[])].filter(w=>!FILLER.has(w));
  return words.length?words.join(' or '):q;
}

async function runSearch(q){
  state.query=q.trim();
  if(!state.query){hits=null;render();return;}
  const seq=++searchSeq;
  $('#results-count').textContent='Buscando en el texto completo…';
  try{
    const rows=await searchLibrary(toQuery(state.query));
    if(seq!==searchSeq)return;   // llego una respuesta vieja, se descarta
    hits=new Map();
    for(const r of rows){
      if(!hits.has(r.document_id))hits.set(r.document_id,{rank:r.rank,excerpts:[]});
      const entry=hits.get(r.document_id);
      entry.rank=Math.max(entry.rank,r.rank);
      entry.excerpts.push({page:r.page_number,text:r.excerpt});
    }
    render();
  }catch(e){
    if(seq!==searchSeq)return;
    hits=new Map();
    render();
    $('#results-count').textContent='No se pudo buscar. Revisá tu conexión.';
  }
}

function search(q){
  $('#search').value=q;
  clearTimeout(searchTimer);
  searchTimer=setTimeout(()=>runSearch(q),320);
}

function reset(){
  state.query='';state.period='';state.type='';hits=null;
  $('#search').value='';$('#university').value='';
  render();
}

/* ---------- eventos ---------- */

$('#search-form').addEventListener('submit',e=>{e.preventDefault();clearTimeout(searchTimer);runSearch($('#search').value)});
$('#search').addEventListener('input',e=>search(e.target.value));
$('#university').addEventListener('change',e=>{state.type=e.target.value;render()});
$('#reset').addEventListener('click',reset);
$('#close-detail').addEventListener('click',()=>$('#detail').close());
$('#close-reader').addEventListener('click',()=>$('#reader').close());
$('#signout').addEventListener('click',()=>signOut());

document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if(b.dataset.query){search(b.dataset.query);$('#search').focus()}
  if(b.hasAttribute('data-period')){state.period=b.dataset.period;render()}
  if(b.dataset.group)openGroup(b.dataset.group);
  if(b.dataset.file)openFile(b.dataset.file);
  if(b.dataset.zip)downloadGroup(b.dataset.zip);
  if(b.hasAttribute('data-clear'))reset();
  if(b.dataset.mode){
    state.mode=b.dataset.mode;
    const w=state.mode==='trabajo';
    document.querySelectorAll('[data-mode]').forEach(x=>{x.classList.toggle('active',x.dataset.mode===state.mode);x.setAttribute('aria-pressed',String(x.dataset.mode===state.mode))});
    $('#breadcrumb').textContent=w?'Resolver una tarea':'Explorar materias';
    $('#title').textContent=w?'¿Qué necesitás resolver?':'¿Qué querés aprender hoy?';
    $('#subtitle').textContent=w?'Describí una tarea y encontrá contenidos de tus materias que pueden ayudarte.':'Buscá en tus materias, libros y apuntes, y descubrí cómo aplicarlos en el trabajo.';
    $('#search-label').textContent=w?'Escribí la tarea o el problema que tenés en el trabajo':'Buscá una materia, un contenido o algo que necesitás resolver';
    $('#search').placeholder=w?'Ej. necesito organizar entregas y controlar stock…':'Ej. exportaciones, incoterms, estadística, stock…';
    if(state.query)runSearch(state.query);   // la misma frase se busca distinto en cada modo
    $('#search').focus();
  }
});

// Traza visible en pantalla: sin ella el fallo era invisible sin abrir la consola.
function step(text){
  const el=$('#gate-step');
  if(!el)return;
  el.textContent=text;
  el.hidden=false;
  console.log('[materia]',text);
}

// Cualquier error no atrapado tambien se muestra, en vez de morir en silencio.
window.addEventListener('error',e=>step(`Error: ${e.message}`));
window.addEventListener('unhandledrejection',e=>step(`Error: ${e.reason?.message||e.reason}`));

$('#login-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=$('#login-button'),error=$('#gate-error');
  button.disabled=true;button.textContent='Entrando…';error.hidden=true;
  try{
    step('1/3 autenticando…');
    await signIn($('#email').value.trim(),$('#password').value);
    $('#password').value='';
    step('2/3 sesión obtenida, leyendo la biblioteca…');
    await start();
    step('3/3 listo');
  }catch(err){
    error.textContent=err.status===400?'Email o contraseña incorrectos.':`No se pudo entrar: ${err.message}`;
    error.hidden=false;
    step(`Falló en: ${err.message}`);
  }finally{
    button.disabled=false;button.textContent='Entrar';
  }
});

/* ---------- arranque ---------- */

function showGate(msg){
  $('#gate').hidden=false;
  if(msg){$('#gate-error').textContent=msg;$('#gate-error').hidden=false;}
  $('#index-status').textContent='SESIÓN CERRADA';
  $('#email').focus();
}

async function start(){
  $('#gate').hidden=true;
  $('#index-status').textContent='CARGANDO ÍNDICE';
  try{
    await loadDocuments();
    step(`2/3 ${files.length} documentos recibidos, armando materias…`);
    makeGroups();
    $('#file-total').textContent=files.length;
    $('#side-count').textContent=`${files.length} archivos · ${groups.length} materias`;
    $('#index-status').textContent='BIBLIOTECA EN LA NUBE';
    $('#signout').hidden=false;
    render();
  }catch(err){
    $('#index-status').textContent='NO SE PUDO CARGAR';
    $('#results').innerHTML=`<div class="empty"><h3>No se pudo leer la biblioteca</h3><p>${esc(err.message).slice(0,300)}</p></div>`;
    $('#gate').hidden=false;   // se vuelve a mostrar el acceso: si no, el error queda tapado
    step(`Falló leyendo la biblioteca: ${String(err.message).slice(0,200)}`);
  }
}

async function init(){
  if(!window.CONFIG?.url||!CONFIG.key){
    $('#index-status').textContent='SIN CONFIGURAR';
    $('#results').innerHTML='<div class="empty"><h3>Falta la configuración</h3><p>El archivo <code>config.js</code> no tiene la dirección del proyecto o la clave pública.</p></div>';
    return;
  }
  try{
    await restore();      // sesion guardada de una visita anterior
    await start();
  }catch{
    showGate();
  }
}

init();
