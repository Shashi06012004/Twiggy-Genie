const fs=require('fs');
const path=require('path');
function walk(d){ let out=[]; for(const f of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,f.name); if(f.isDirectory()) out.push(...walk(p)); else out.push(p);} return out; }
function convert(s){
  // remove import type lines
  s = s.replace(/^import type \{[^}]+\} from '[^']+';\r?\n/gm, '');
  s = s.replace(/^import type .*;\r?\n/gm, '');
  // remove ` as any` ` as User` ` as const` keep as const? remove
  s = s.replace(/ as any/g, '');
  s = s.replace(/ as User/g, '');
  s = s.replace(/ as string \| undefined/g, '');
  s = s.replace(/ as string\)/g, ')');
  s = s.replace(/\(req: any, res\)/g, '(req, res)');
  s = s.replace(/\(req: any, res, next\)/g, '(req, res, next)');
  s = s.replace(/\(req: any, res: any, next: any\)/g, '(req, res, next)');
  s = s.replace(/\(req: any, res: any\)/g, '(req, res)');
  s = s.replace(/\(_req, res\)/g, '(_req, res)');
  s = s.replace(/\(err: any, _req: express\.Request, res: express\.Response, _next: express\.NextFunction\)/g, '(err, _req, res, _next)');
  s = s.replace(/\(req, res: any\)/g, '(req, res)');
  // function param types
  s = s.replace(/function (\w+)\(([^)]*)\): [^{]+ \{/g, (m,name,args)=>`function ${name}(${stripParamTypes(args)}) {`);
  s = s.replace(/function (\w+)\(([^)]*)\) \{/g, (m,name,args)=>`function ${name}(${stripParamTypes(args)}) {`);
  // arrow params with types
  s = s.replace(/async \(([^)]*)\): Promise<[^>]+> =>/g, (m,args)=>`async (${stripParamTypes(args)}) =>`);
  s = s.replace(/async \(([^)]*)\) =>/g, (m,args)=>`async (${stripParamTypes(args)}) =>`);
  s = s.replace(/\(([^)]*)\) =>/g, (m,args)=>{
    // only strip if looks like typed params
    if(!args.includes(':')) return m;
    return `(${stripParamTypes(args)}) =>`;
  });
  // variable type annotations
  s = s.replace(/: any/g, '');
  s = s.replace(/: string/g, '');
  s = s.replace(/: number/g, '');
  s = s.replace(/: boolean/g, '');
  s = s.replace(/: void/g, '');
  s = s.replace(/: unknown/g, '');
  // return type annotations on exported functions
  s = s.replace(/export function (\w+)\(([^)]*)\): [A-Za-z0-9_\[\]\|<>\{\} :,'\.]+ \{/g, (m,name,args)=>`export function ${name}(${stripParamTypes(args)}) {`);
  s = s.replace(/export async function (\w+)\(([^)]*)\): [^{]+ \{/g, (m,name,args)=>`export async function ${name}(${stripParamTypes(args)}) {`);
  // leftover ": something" before = or ; or ) on simple cases
  s = s.replace(/(const|let|var) (\w+): [A-Za-z0-9_<>\[\]\|\. \?]+ =/g, '$1 $2 =');
  s = s.replace(/(const|let|var) (\w+): [A-Za-z0-9_<>\[\]\|\. \?]+;/g, '$1 $2;');
  // zod infer / generics in function sigs
  s = s.replace(/<[^>]+>/g, (m)=> {
    // keep JSX? no JSX here
    if(m.includes('Map<')||m.includes('Set<')||m.includes('Promise<')||m.includes('Record<')) return '';
    return '';
  });
  // non-null assertions
  s = s.replace(/!\./g, '.');
  s = s.replace(/!\)/g, ')');
  s = s.replace(/!;/g, ';');
  // cleanup double spaces
  s = s.replace(/\n{3,}/g, '\n\n');
  return s;
}
function stripParamTypes(args){
  if(!args.trim()) return args;
  // split by top-level commas
  const parts=[]; let depth=0,cur='';
  for(const ch of args){ if(ch==='{'||ch==='['||ch==='(') depth++; if(ch==='}'||ch===']'||ch===')') depth--; if(ch===','&&depth===0){parts.push(cur); cur='';} else cur+=ch; }
  if(cur) parts.push(cur);
  return parts.map(p=>{
    // remove type annotation but keep default
    // patterns: name: Type = default, name: Type, name?: Type
    let s = p.trim();
    if(!s) return s;
    // keep destructured params as-is if no colon at top level for type annotation
    const m = s.match(/^(\.\.\.)?([A-Za-z_$][A-Za-z0-9_$]*)(\?)?(:\s*[^=]+)?(\s*=\s*[\s\S]+)?$/);
    if(m){
      return (m[1]||'') + m[2] + (m[5]||'');
    }
    // destructured { ... }: Type
    const m2 = s.match(/^(\{[\s\S]*\})(\s*:\s*[^=]+)?(\s*=\s*[\s\S]+)?$/);
    if(m2){ return m2[1] + (m3=m2[3]||''); }
    return s;
  }).join(', ');
}
const files = walk('src').filter(f=>f.endsWith('.ts'));
for(const f of files){
  const out = f.replace(/\.ts$/, '.js');
  if(out === f) continue;
  const s = fs.readFileSync(f,'utf8');
  fs.writeFileSync(out, convert(s));
  console.log('converted', f, '->', out);
}
