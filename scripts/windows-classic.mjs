import fs from 'node:fs';
import {terminal} from './terminal.mjs';

const web='dist/resources/app/web';
fs.cpSync('desktop/web',web,{recursive:true});
fs.copyFileSync('mobile/web/logo.png',web+'/logo.png');
terminal(web);
// Keep the original interface and reserve a small footer below the scrollable workspace.
const page=web+'/terminal.html';
const html=fs.readFileSync(page,'utf8');
const logo=html.match(/<footer class="lenlu-product-footer".*?<img src="([^"]+)"[^>]*>.*?<\/footer>/);
if(!logo)throw Error('Classic footer artwork is missing');
fs.writeFileSync(page,html.replace(logo[0],'').replace('</body>',
  '<footer class="classic-credit"><img width="46" height="16" alt="Lenlu Groups" src="'+logo[1]+'"></footer></body>'));
fs.appendFileSync(web+'/terminal/layout.css',`
body{padding-bottom:24px;box-sizing:border-box}
.classic-credit{position:fixed;bottom:3px;left:50%;transform:translateX(-50%);height:17px;pointer-events:none}
.classic-credit img{display:block;object-fit:contain}
`);
