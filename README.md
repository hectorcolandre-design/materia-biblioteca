# materia — biblioteca privada de estudio

Interfaz web para consultar una biblioteca personal de material de estudio
(Universidad Siglo 21, Lic. en Logística Global). Los documentos y su texto
viven en Supabase; esta página solo los consulta.

## Qué es público y qué no

Este repositorio es público porque GitHub Pages lo necesita para publicar
gratis. Lo único que contiene es el front-end.

**Público** — lo que ves acá:

- El código de la página: HTML, CSS y JavaScript
- La URL del proyecto de Supabase
- La clave *publishable*, diseñada por Supabase para viajar al navegador

**Privado** — nada de esto está en el repositorio:

- Los documentos y el texto extraído
- El usuario y la contraseña de acceso
- La clave *service_role*, que jamás toca el navegador

La clave publishable no da acceso a nada por sí sola. Cada tabla tiene Row
Level Security con políticas que solo devuelven las filas cuyo `owner_id`
coincide con el usuario autenticado. Sin iniciar sesión, la API responde
listas vacías.

## Estructura

| Archivo | Qué hace |
|---|---|
| `index.html` | Estructura: pantalla de acceso y aplicación |
| `app.js` | Sesión, consultas a Supabase, agrupado y render |
| `config.js` | URL del proyecto y clave publishable |
| `styles.css` | Diseño general |
| `library.css` | Fichas de documento y lector |
| `auth.css` | Pantalla de acceso y fragmentos de búsqueda |
| `manifest.webmanifest` | Nombre, colores e íconos para instalarla como app |
| `icons/` | Íconos de la app para iPhone y Android |

## Cómo funciona la búsqueda

Sin texto en el buscador, el filtrado es local sobre los documentos ya
cargados. Al escribir una consulta, se llama a la función
`search_private_library` de Postgres, que busca en el texto completo de todas
las páginas y devuelve el fragmento exacto donde aparece el término, con la
coincidencia resaltada y el número de página.

## Instalarla en el teléfono

La página se puede instalar como una app, con su ícono en la pantalla de inicio. Se abre a pantalla
completa, sin la barra del navegador. Lo que lo hace posible es `manifest.webmanifest` y los íconos
de la carpeta `icons/`.

- **iPhone:** abrir la página en Safari → botón Compartir → "Agregar a pantalla de inicio".
- **Android:** abrir la página en Chrome → menú ⋮ → "Instalar app" o "Agregar a la pantalla principal".

La app instalada guarda su propia sesión: la primera vez hay que entrar con el usuario y la contraseña.
Necesita internet, porque los documentos están en Supabase.

## Correrlo local

```bash
node serve.mjs
```

Queda en http://127.0.0.1:4320. Hace falta un servidor: abrir `index.html`
directamente con doble clic no funciona, porque el navegador bloquea por CORS
los módulos de JavaScript y las llamadas `fetch` bajo el protocolo `file://`.

## De dónde salen los datos

La carga y actualización se hacen desde otro proyecto, no versionado acá: un
indexador que extrae el texto de los PDF, Word y PowerPoint originales, y un
script que sincroniza los cambios contra Supabase.
