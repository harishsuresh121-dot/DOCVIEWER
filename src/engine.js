export const colName = n => { let s=''; for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s; };
export function calculate(cells, address, trail=new Set()) {
  if(trail.has(address))return '#CYCLE!';
  const raw=cells[address]??''; if(!String(raw).startsWith('='))return raw;
  const visited=new Set(trail).add(address);
  try {
    const val=a=>{const v=calculate(cells,a,visited);if(String(v).startsWith('#'))throw Error(v);if(v==='')return 0;const n=Number(v);if(!Number.isFinite(n))throw Error('#VALUE!');return n;};
    let exp=raw.slice(1).toUpperCase().replace(/(SUM|AVERAGE|MIN|MAX|COUNT)\(([^()]*)\)/g,(_,fn,args)=>{
      const values=args.split(',').flatMap(part=>{part=part.trim();if(/^[A-Z]+\d+:[A-Z]+\d+$/.test(part)){const [a,b]=part.split(':').map(x=>{const [,c,r]=x.match(/([A-Z]+)(\d+)/);return [Array.from(c).reduce((n,v)=>n*26+v.charCodeAt(0)-64,0)-1,+r];});if((b[0]-a[0]+1)*(b[1]-a[1]+1)>10000)throw Error('#RANGE!');const out=[];for(let r=a[1];r<=b[1];r++)for(let c=a[0];c<=b[0];c++)out.push(val(colName(c)+r));return out;}return /^[A-Z]+\d+$/.test(part)?val(part):Number(part);});
      return fn==='SUM'?values.reduce((a,b)=>a+b,0):fn==='AVERAGE'?values.reduce((a,b)=>a+b,0)/values.length:fn==='COUNT'?values.length:fn==='MIN'?Math.min(...values):Math.max(...values);
    }).replace(/\b[A-Z]+[1-9]\d*\b/g,a=>String(val(a)));
    // Small arithmetic parser: never execute spreadsheet input as JavaScript.
    const tokens=exp.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?|[()+\-*/^]/g)||[];
    if(tokens.join('')!==exp.replace(/\s/g,''))throw Error('#FORMULA!');let i=0;
    const atom=()=>{if(tokens[i]==='+'){i++;return atom();}if(tokens[i]==='-'){i++;return -atom();}if(tokens[i]==='('){i++;const v=add();if(tokens[i++]!==')')throw Error('#FORMULA!');return v;}const v=Number(tokens[i++]);if(!Number.isFinite(v))throw Error('#FORMULA!');return v;};
    const power=()=>{let v=atom();if(tokens[i]==='^'){i++;v=v**power();}return v;};
    const mul=()=>{let v=power();while(['*','/'].includes(tokens[i])){const op=tokens[i++],b=power();if(op==='/'&&b===0)throw Error('#DIV/0!');v=op==='*'?v*b:v/b;}return v;};
    const add=()=>{let v=mul();while(['+','-'].includes(tokens[i])){const op=tokens[i++],b=mul();v=op==='+'?v+b:v-b;}return v;};
    const result=add();if(i!==tokens.length||!Number.isFinite(result))throw Error('#FORMULA!');return Math.round(result*1e10)/1e10;
  }catch(e){return e.message.startsWith('#')?e.message:'#FORMULA!';}
}
