/* Optional local preview server (not needed to use the app — you can just open index.html).
   Run: node server.js   then visit http://localhost:8123 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8123;
const TYPES = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png' };

http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  const file = path.join(__dirname, rel);
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  });
}).listen(PORT, () => console.log('CHEM//SIM dev server: http://localhost:' + PORT));
