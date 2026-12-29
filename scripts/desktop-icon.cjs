// Render Cueproof's SVG at the native macOS icon sizes.
const fs = require('node:fs');
const {chromium} = require('../target/gui-tools/node_modules/playwright-core');
const {execFileSync} = require('node:child_process');
async function render() {
  const dir = 'target/desktop/Cueproof.iconset';
  fs.mkdirSync(dir, {recursive:true});
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage();
    await page.setContent('<style>body{margin:0}svg{display:block;width:100%}</style>'+
      fs.readFileSync('desktop/mark.svg','utf8'));
    for (const size of [16,32,128,256,512]) {
      for(const scale of [1,2]) {
        await page.setViewportSize({width:size*scale, height:size*scale});
        const name = dir+'/icon_'+size+'x'+size+(scale===2?'@2x':'')+'.png';
        await page.screenshot({path:name,omitBackground:true});
      }
    }
  } finally { await browser.close(); }
  execFileSync('iconutil',['-c','icns',dir]);
}
render().catch(e=>{console.error(e);process.exitCode=1});
