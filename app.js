const $=s=>document.querySelector(s);
const norm=s=>String(s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// ts_headline marca las coincidencias con <b>. Se escapa todo y se devuelven solo esas.
const excerpt=s=>esc(s).replace(/&lt;b&gt;/g,'<b>').replace(/&lt;\/b&gt;/g,'</b>');

const state={query:'',period:'',type:'',mode:'materias'};
let files=[],groups=[],hits=null;   // hits: resultado de la busqueda full-text, o null si no hay busqueda

const uses=[
 [/cadena|suministro|abastec/,['Gestionar proveedores, inventarios y niveles de servicio',['Abastecimiento','Inventarios','Distribución']]],
 [/estrategia global/,['Evaluar mercados y diseñar una estrategia internacional',['Entorno global','Competitividad','Estrategia']]],
 [/transporte|seguro|carga/,['Planificar transportes, calcular costos y reducir riesgos',['Transporte','Seguros','Cargas']]],
 [/emprend/,['Convertir una idea en un proyecto de negocio evaluable',['Modelo de negocio','Clientes','Finanzas']]],
 [/formulacion|evaluacion de proyectos/,['Analizar la viabilidad y el riesgo de una inversión',['Flujo de fondos','Evaluación','Riesgo']]],
 [/estadistic|analisis cuantitativo/,['Analizar datos, comparar resultados y estimar tendencias',['Datos','Probabilidad','Decisiones']]],
 [/simulacion/,['Comparar escenarios antes de cambiar una operación',['Modelos','Escenarios','Decisiones']]],
 [/logistic/,['Organizar stock, depósitos, pedidos y entregas',['Inventarios','Operaciones','Distribución']]],
 [/economia/,['Interpretar precios, demanda y cambios del mercado',['Mercados','Precios','Demanda']]],
 [/export/,['Preparar operaciones y documentación de exportación',['Comercio exterior','Documentación','Incoterms']]],
 [/import/,['Planificar costos, documentos y procesos de importación',['Comercio exterior','Aduana','Costos']]],
 [/marketing/,['Investigar mercados y preparar una propuesta comercial',['Mercados','Clientes','Estrategia']]],
 [/marco legal|mercado legal|regimen tributario/,['Revisar requisitos legales y tributarios de una operación',['Normas','Contratos','Tributos']]],
 [/recursos humanos|adm rh|cultura organizacional/,['Coordinar personas, equipos y cambios organizacionales',['Personas','Equipos','Organización']]],
 [/operaciones/,['Diseñar procesos y mejorar tiempos, capacidad y calidad',['Procesos','Capacidad','Mejora']]],
 [/administracion/,['Organizar recursos, objetivos y decisiones de gestión',['Gestión','Planificación','Control']]],
 [/contabilidad/,['Registrar operaciones y comprender informes contables',['Registros','Estados contables','Control']]],
 [/matematica/,['Resolver cálculos y modelar problemas de gestión',['Cálculo','Modelos','Decisiones']]],
 [/tecnologia|informatico/,['Usar herramientas digitales para ordenar y automatizar información',['Tecnología','Información','Automatización']]],
 [/practica|seminario|efip|general/,['Integrar conocimientos de la carrera en casos y trabajos profesionales',['Integración','Casos','Práctica profesional']]],
];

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
  files=[];groups=[];hits=null;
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

const COLUMNS='id,name,source_path,folder,extension,byte_size,page_count,readable_page_count,extraction_status,summary';

async function loadDocuments(){
  const rows=await api(`/rest/v1/documents?select=${COLUMNS}&order=name.asc&limit=2000`);
  files=rows.map(d=>({id:d.id,name:d.name,path:d.source_path,folder:d.folder,extension:d.extension,
    bytes:d.byte_size,pages:d.page_count,textPages:d.readable_page_count,
    status:d.extraction_status,intro:d.summary||''}));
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

/* ---------- agrupado y filtros ---------- */

function title(s){return s.replace(/[_-]+/g,' ').toLowerCase().replace(/(^|[ /])\p{L}/gu,m=>m.toUpperCase()).replace(/\bEfip\b/gi,'EFIP').replace(/\bRh\b/g,'RH');}
function period(folder){return folder==='.'?'Material general':folder.split('/')[0];}
function subject(folder){if(folder==='.')return 'Material general y EFIP';return title(folder.split('/').at(-1));}

function makeGroups(){
  const map=new Map();
  for(const f of files){
    const key=f.folder||'.';
    if(!map.has(key))map.set(key,{id:key,name:subject(key),period:period(key),folder:key,files:[]});
    map.get(key).files.push(f);
  }
  groups=[...map.values()].map(g=>{
    const hit=uses.find(([rx])=>rx.test(norm(g.name+' '+g.folder)));
    const [application,topics]=hit?.[1]??['Consultar los contenidos y relacionarlos con una tarea concreta del trabajo',['Material de estudio','Aplicación laboral']];
    return {...g,application,topics,
      pages:g.files.reduce((n,f)=>n+f.pages,0),
      readable:g.files.filter(f=>f.textPages>0).length,
      search:norm(g.name+' '+g.folder+' '+g.files.map(f=>f.name+' '+f.intro).join(' '))};
  });
}

function icon(g){const n=norm(g.name);if(/logistic|cadena|transporte|import|export/.test(n))return '⇄';if(/matem|estad|cuant|simul/.test(n))return 'σ';if(/marketing|econom/.test(n))return '◎';if(/legal|tribut/.test(n))return '§';if(/tecnol|informat/.test(n))return '</>';if(/practica|seminario|efip/.test(n))return '✓';return '▤';}
function colors(g){const n=norm(g.name);if(/logistic|cadena|transporte|operac/.test(n))return ['#e7f4ef','#37826d'];if(/matem|estad|cuant|simul|tecnol|informat/.test(n))return ['#eaf0ff','#3862ad'];if(/marketing|econom|contab|admin|emprend/.test(n))return ['#fff2df','#a17432'];return ['#f0ebfa','#805db1'];}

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
  const rows=g.matching.flatMap(f=>(hits.get(f.id)?.excerpts??[]).slice(0,1).map(e=>({...e,name:f.name})));
  if(!rows.length)return '';
  return `<div class="excerpts">${rows.slice(0,2).map(e=>
    `<p class="excerpt">${excerpt(e.text)}<span class="excerpt-src">${esc(e.name)} · página ${e.page}</span></p>`).join('')}</div>`;
}

function render(){
  const list=found(),count=list.reduce((n,g)=>n+g.matching.length,0);
  $('#results-count').textContent=`${list.length} ${list.length===1?'materia':'materias'} · ${count} ${count===1?'archivo':'archivos'}`;
  $('#results-title').textContent=state.query?'Resultados en tus materiales':state.period?title(state.period):'Explorá tus materias';
  $('#reset').hidden=!state.query&&!state.period&&!state.type;
  $('#results').innerHTML=list.length?list.map(g=>{
    const [tint,ink]=colors(g);
    return `<article class="card" style="--tint:${tint};--ink:${ink}"><div class="card-top"><span class="subject-icon" aria-hidden="true">${esc(icon(g))}</span><span class="area-tag">${esc(title(g.period))}</span></div><h3>${esc(g.name)}</h3><p class="university">Universidad Siglo 21</p><p class="career">${g.matching.length} de ${g.files.length} materiales · ${g.pages.toLocaleString('es-AR')} páginas</p>${cardExcerpts(g)}<p class="micro-label">CONTENIDOS</p><div class="topics">${g.topics.map(t=>`<span class="topic">${esc(t)}</span>`).join('')}</div><div class="application"><strong>EN EL TRABAJO</strong><p>${esc(g.application)}</p></div><button class="card-open" data-group="${esc(g.id)}">Abrir materia y materiales <span aria-hidden="true">↗</span></button></article>`;
  }).join(''):'<div class="empty"><h3>No encontramos ese contenido</h3><p>Probá con “stock”, “costos”, “exportación” o “estadística”.</p><button class="primary" data-clear>Ver todas las materias</button></div>';
  renderPeriods();
  return list;
}

const statusOf=f=>f.status==='indexed'?['Texto disponible','ok']:f.status==='partial'?['Lectura parcial','partial']:f.status==='no_text'?['Documento escaneado','scan']:['No se pudo leer','error'];

function openGroup(id){
  const g=groups.find(x=>x.id===id);
  if(!g)return;
  const shown=matches(g);
  $('#detail-content').innerHTML=`<header class="detail-header"><span class="demo-badge">${esc(title(g.period))}</span><h2 id="detail-title">${esc(g.name)}</h2><span class="university">Universidad Siglo 21 · ${g.files.length} materiales</span><p>${esc(g.application)}</p></header><div class="library-detail"><div class="detail-summary"><strong>${g.pages.toLocaleString('es-AR')}</strong><span>páginas</span><strong>${g.readable}</strong><span>archivos con texto</span></div><h3>Archivos de la materia</h3><p class="result-note">${shown.length===g.files.length?'Todos los materiales':`${shown.length} materiales coinciden con tu búsqueda`}</p><div class="document-list">${shown.map(f=>{
    const [label,kind]=statusOf(f);
    const hitRows=hits?.get(f.id)?.excerpts??[];
    return `<article class="document-row"><div class="file-type">${esc(f.extension)}</div><div class="file-info"><h4>${esc(f.name)}</h4><p>${f.pages?`${f.pages.toLocaleString('es-AR')} páginas · `:''}<span class="file-status ${kind}">${label}</span></p>${f.intro?`<p class="file-intro">${esc(f.intro.slice(0,210))}${f.intro.length>210?'…':''}</p>`:''}${hitRows.length?`<div class="excerpts">${hitRows.slice(0,3).map(e=>`<p class="excerpt">${excerpt(e.text)}<span class="excerpt-src">página ${e.page}</span></p>`).join('')}</div>`:''}</div><button class="read-file" data-file="${esc(f.id)}" ${f.status==='error'?'disabled':''}>${f.textPages?'Leer contenido':'Ver ficha'}</button></article>`;
  }).join('')}</div></div><p class="detail-foot">Los archivos originales permanecen sin cambios en tu computadora. Acá se consulta el texto extraído.</p>`;
  if(!$('#detail').open)$('#detail').showModal();
  $('#detail').scrollTop=0;
}

async function openFile(id){
  const f=files.find(x=>x.id===id);
  if(!f)return;
  $('#reader-content').innerHTML=`<header class="detail-header"><h2 id="reader-title">${esc(f.name)}</h2><p>Cargando contenido…</p></header>`;
  if(!$('#reader').open)$('#reader').showModal();
  try{
    const pages=await loadPages(id,f.pages);
    $('#reader-content').innerHTML=`<header class="detail-header"><span class="demo-badge">${esc(f.extension)}</span><h2 id="reader-title">${esc(f.name)}</h2><p>${pages.length.toLocaleString('es-AR')} páginas o secciones · Texto extraído para consulta</p></header><div class="reader-pages">${pages.map((p,i)=>`<section class="reader-page"><h3>Página ${i+1}</h3>${p.trim()?`<pre>${esc(p)}</pre>`:'<p class="no-text">Esta página no contiene texto extraíble.</p>'}</section>`).join('')}</div>`;
  }catch{
    $('#reader-content').innerHTML=`<header class="detail-header"><h2 id="reader-title">${esc(f.name)}</h2><p>No se pudo cargar este contenido. Revisá tu conexión y probá de nuevo.</p></header>`;
  }
}

/* ---------- busqueda ---------- */

let searchSeq=0,searchTimer=null;

async function runSearch(q){
  state.query=q.trim();
  if(!state.query){hits=null;render();return;}
  const seq=++searchSeq;
  $('#results-count').textContent='Buscando en el texto completo…';
  try{
    const rows=await searchLibrary(state.query);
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
$('#signout').addEventListener('click',signOut);

document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if(b.dataset.query){search(b.dataset.query);$('#search').focus()}
  if(b.hasAttribute('data-period')){state.period=b.dataset.period;render()}
  if(b.dataset.group)openGroup(b.dataset.group);
  if(b.dataset.file)openFile(b.dataset.file);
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
