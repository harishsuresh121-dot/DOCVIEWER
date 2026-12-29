import fs from 'node:fs'; const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const BING_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
class Bing {
  constructor() {
    this.ready = false;
  }
  async init() {
    const r = await fetch('https://www.bing.com/translator', { headers: { 'User-Agent': BING_UA, 'Accept-Language': 'en-US,en;q=0.9' } });
    const html = await r.text();
    const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
    const ig = (html.match(/IG:"([^"]+)"/) || [])[1];
    const iid = (html.match(/data-iid="(translator\.\d+)"/) || [])[1] || 'translator.5028';
    const abuse = html.match(/params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)"/) || [];
    if (!ig || !abuse[1]) throw new Error('Bing session parse failed');
    this.ig = ig;
    this.iid = iid;
    this.key = abuse[1];
    this.token = abuse[2];
    this.cookies = cookies;
    this.ready = true;
  }
  async translate(text, to) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        if (!this.ready) await this.init();
        const body = new URLSearchParams({ fromLang: 'en', text, to, token: this.token, key: this.key });
        const t = await fetch(`https://www.bing.com/ttranslatev3?isVertical=1&IG=${this.ig}&IID=${this.iid}.1`, {
          method: 'POST',
          headers: { 'User-Agent': BING_UA, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: this.cookies, Referer: 'https://www.bing.com/translator' },
          body,
        });
        if (!t.ok) throw new Error('http ' + t.status);
        const j = await t.json();
        const out = j?.[0]?.translations?.[0]?.text;
        if (typeof out !== 'string' || !out) throw new Error('bad shape ' + JSON.stringify(j).slice(0, 120));
        return out;
      } catch (error) {
        this.ready = false;
        if (attempt === 4) throw error;
        await sleep(700 * (attempt + 1));
      }
    }
    return '';
  }
}



const root='src/docviewer/locales';const labels=JSON.parse(fs.readFileSync('scripts/work-labels.json','utf8'));const bing=new Bing();await bing.init();const tables={};const jobs=[];
for(const file of fs.readdirSync(root)){if(file==='en.json')continue;const code=file.slice(0,-5);const l=tables[code]=JSON.parse(fs.readFileSync(root+'/'+file,'utf8'));for(const [k,v] of Object.entries(labels)){if(l[k])continue;if(['kok','mni','sat'].includes(code))l[k]=v;else jobs.push([code,k,v]);}fs.writeFileSync(root+'/'+file,JSON.stringify(l,null,2)+'\n');}
let next=0,done=0;await Promise.all(Array.from({length:6},async()=>{while(next<jobs.length){const [code,k,v]=jobs[next++];try{tables[code][k]=await bing.translate(v,code);}catch{tables[code][k]=v;}fs.writeFileSync(root+'/'+code+'.json',JSON.stringify(tables[code],null,2)+'\n');if(++done%100===0)console.log(done+'/'+jobs.length);}}));console.log('Labels complete.');