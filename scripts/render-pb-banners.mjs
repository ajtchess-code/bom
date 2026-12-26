// Import finished artwork instead of covering the original sign with a text box.
// Usage: node scripts/render-pb-banners.mjs ko path/to/ko.png
// Supply a square, full-bleed sheet of three equal rows in the order below.
import sharp from 'sharp';
import {fileURLToPath} from 'node:url';
import {languages} from '../tools/misfit/pb-language.mjs';

const [lang,file]=process.argv.slice(2);
if(!languages.includes(lang)||!file)throw Error('Expected '+languages.join('|')+' and a banner sheet');
const {width,height}=await sharp(file).metadata();
if(width!==height||width<1200||height%3)throw Error('Expected a square sheet at least 1200px wide, divisible by three');
const rows=['signups','schedule','officers'];
for(const [index,kind] of rows.entries()){
 const output=new URL(`../apps/dashboard/public/wosb/pb/pb-${kind}-banner.${lang}.webp`,import.meta.url);
 await sharp(file).extract({left:0,top:index*height/3,width,height:height/3})
  .webp({quality:93,effort:6}).toFile(fileURLToPath(output));
}
