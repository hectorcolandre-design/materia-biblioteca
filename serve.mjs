// Servidor local solo para probar la version de nube antes de publicarla.
// Sirve la carpeta cloud/ en el puerto 4320. No sirve datos: eso lo da Supabase.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const root = new URL('./', import.meta.url);
const allowed = {
  '/': 'index.html', '/index.html': 'index.html',
  '/config.js': 'config.js', '/app.js': 'app.js',
  '/styles.css': 'styles.css', '/library.css': 'library.css', '/auth.css': 'auth.css',
  '/manifest.webmanifest': 'manifest.webmanifest',
  '/icons/icon-192.png': 'icons/icon-192.png', '/icons/icon-512.png': 'icons/icon-512.png',
  '/icons/icon-maskable-512.png': 'icons/icon-maskable-512.png', '/icons/apple-touch-icon.png': 'icons/apple-touch-icon.png',
};
const mime = {html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  webmanifest: 'application/manifest+json', png: 'image/png'};

const server = http.createServer(async (req, res) => {
  const file = allowed[new URL(req.url, 'http://localhost').pathname];
  if (!file) { res.writeHead(404); res.end('No encontrado'); return; }
  try {
    const data = await readFile(fileURLToPath(new URL(file, root)));
    res.writeHead(200, {'Content-Type': mime[file.split('.').pop()], 'Cache-Control': 'no-store'});
    res.end(data);
  } catch {
    res.writeHead(500); res.end('No se pudo abrir la pagina');
  }
});

server.listen(4320, '127.0.0.1', () => console.log('materia: http://127.0.0.1:4320'));
