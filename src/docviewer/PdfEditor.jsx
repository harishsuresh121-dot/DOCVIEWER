import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eraser, Highlighter, Info, PenLine, Strikethrough, Type, Underline, Undo2 } from 'lucide-react';
import { openPdf, renderPage } from './pdfRender';
import { useI18n } from './i18n';
import { drafts, DRAFT_KEYS, debounce } from './drafts';

export default function PdfEditor({ file, mode, edits, onChange }) {
  const { t } = useI18n();
  const [doc, setDoc] = useState(null), [page, setPage] = useState(1), [error, setError] = useState('');
  const [size, setSize] = useState({ width: 595, height: 842 });
  const [text, setText] = useState(''), [fontSize, setFontSize] = useState(14), [color, setColor] = useState(mode === 'annotate' ? '#ffcf00' : '#111111');
  const [action, setAction] = useState(mode === 'annotate' ? 'highlight' : mode === 'fill-sign' ? 'draw' : mode === 'edit-text' ? 'replace' : 'text');
  const [draft, setDraft] = useState(null);
  const [pendingDraft, setPendingDraft] = useState(null);
  const [draftReady, setDraftReady] = useState(false);
  const canvasRef = useRef(null), start = useRef(null), gesture = useRef(null);
  const draftKey = useMemo(() => (file ? DRAFT_KEYS.annotations(mode, file) : ''), [file, mode]);

  // Offer recovery of unsaved annotations for this exact file/editor mode.
  useEffect(() => {
    setDraftReady(false);
    setPendingDraft(null);
    if (!draftKey) return;
    const saved = drafts.load(draftKey);
    const savedEdits = saved?.data?.edits;
    if (savedEdits && Object.values(savedEdits).some((marks) => Array.isArray(marks) && marks.length)) {
      setPendingDraft({ edits: savedEdits, savedAt: saved.savedAt || Date.now() });
    }
    setDraftReady(true);
  }, [draftKey]);

  const saveDraft = useMemo(
    () => debounce((key, nextEdits) => {
      if (!key) return;
      if (Object.values(nextEdits || {}).some((marks) => Array.isArray(marks) && marks.length)) {
        drafts.save(key, { edits: nextEdits });
      } else {
        drafts.remove(key);
      }
    }, 300),
    [],
  );

  // Autosave annotation edits while editing (never while a recovery prompt is pending).
  useEffect(() => {
    if (!draftReady || !draftKey || pendingDraft) return undefined;
    saveDraft(draftKey, edits);
    return undefined;
  }, [edits, draftKey, draftReady, pendingDraft, saveDraft]);

  useEffect(() => () => saveDraft.cancel(), [saveDraft]);
  useEffect(() => {
    let alive = true, loaded;
    openPdf(file).then(d => { loaded=d; if(alive)setDoc(d); else d.destroy(); }).catch(e=>alive&&setError(e.message));
    return () => {alive=false;loaded?.destroy();};
  }, [file]);
  useEffect(() => {
    if(!doc)return;
    let alive=true;
    renderPage(doc,page,1.5).then(({canvas,width,height})=>{if(alive&&canvasRef.current){const target=canvasRef.current;target.width=canvas.width;target.height=canvas.height;target.getContext('2d').drawImage(canvas,0,0);setSize({width,height});}canvas.width=canvas.height=0;}).catch(e=>alive&&setError(e.message));
    return()=>{alive=false;};
  },[doc,page]);
  const marks=edits[page]||[];
  const actions = [
    { value: 'text', label: t('tool.add-text'), Icon: Type },
    { value: 'highlight', label: t('work.highlight'), Icon: Highlighter },
    { value: 'underline', label: t('work.underline'), Icon: Underline },
    { value: 'strike', label: t('work.strikethrough'), Icon: Strikethrough },
    { value: 'draw', label: t('work.draw'), Icon: PenLine },
    ...(mode === 'edit-text' ? [{ value: 'replace', label: t('work.replace'), Icon: Eraser }] : []),
  ];
  const selectAction = (value) => {
    setAction(value);
    if (['underline', 'strike'].includes(value) && color === '#ffcf00') setColor('#111111');
  };
  const add = mark => onChange({...edits,[page]:[...marks,mark]});
  const point=e=>{const r=e.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];};
  const down=e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);start.current=point(e);const [x,y]=start.current;gesture.current={kind:action,x,y,w:0,h:0,text,color,size:fontSize,points:[[x,y]]};setDraft(gesture.current);};
  const move=e=>{if(!start.current)return;const [x,y]=point(e),[sx,sy]=start.current;gesture.current={...gesture.current,x:Math.min(x,sx),y:Math.min(y,sy),w:Math.abs(x-sx),h:Math.abs(y-sy),points:[...gesture.current.points,[x,y]]};setDraft(gesture.current);};
  const up=e=>{if(!start.current)return;let mark=gesture.current;if(action==='text'){mark={...mark,x:start.current[0],y:start.current[1]};if(!text.trim()){start.current=null;setDraft(null);return;}}if(action==='replace'&&!text.trim()){start.current=null;setDraft(null);return;}if(['underline','strike'].includes(action)&&mark.w<0.01){start.current=null;setDraft(null);return;}if(['highlight','replace'].includes(action)&&(mark.w<0.005||mark.h<0.005)){start.current=null;setDraft(null);return;}add(mark);start.current=null;setDraft(null);};
  return <div className="dv-editor">
    {error&&<p role="alert" className="dv-tool-error">{error}</p>}
    {pendingDraft&&<div className="dv-compare-warn" role="status" style={{flexDirection:'column',alignItems:'flex-start',gap:6}}>
      <strong>Unsaved annotation draft found</strong>
      <small>Saved {new Date(pendingDraft.savedAt).toLocaleString()} for this file. Restore it or discard it?</small>
      <div className="dv-work-row">
        <button type="button" className="dv-primary" onClick={()=>{onChange(pendingDraft.edits);setPendingDraft(null);}}>Restore Draft</button>
        <button type="button" className="dv-secondary" onClick={()=>{if(draftKey)drafts.remove(draftKey);setPendingDraft(null);}}>Discard Draft</button>
      </div>
    </div>}
    <div className="dv-editor-info" role="note">
      <Info size={18} />
      <span>{t('work.editorNote')}</span>
    </div>
    <div className="dv-editor-toolbar">
      <div className="dv-editor-pages">
        <button type="button" aria-label={`${t('work.page')} - 1`} disabled={page<=1} onClick={()=>setPage(page-1)}>‹</button>
        <span><small>{t('work.page')}</small><strong>{page} / {doc?.numPages||'…'}</strong></span>
        <button type="button" aria-label={`${t('work.page')} + 1`} disabled={!doc||page>=doc.numPages} onClick={()=>setPage(page+1)}>›</button>
      </div>
      <button type="button" className="dv-editor-undo" disabled={!marks.length} onClick={()=>onChange({...edits,[page]:marks.slice(0,-1)})}>
        <Undo2 size={16} /><span>{t('work.undo')}</span>
      </button>
    </div>
    <div className="dv-editor-tools" role="group" aria-label={t('work.action')}>
      {actions.map(({ value, label, Icon }) => (
        <button
          type="button"
          key={value}
          className={`dv-editor-tool ${action===value?'selected':''}`}
          aria-pressed={action===value}
          onClick={()=>selectAction(value)}
        >
          <Icon size={17} /><span>{label}</span>
        </button>
      ))}
    </div>
    {['text','replace'].includes(action)&&<label className="dv-field">{t('work.text')}<textarea value={text} onChange={e=>setText(e.target.value)}/></label>}
    <div className="dv-editor-options"><label>{t('work.size')} <input type="number" min="1" max="100" value={fontSize} onChange={e=>setFontSize(Math.max(1,Math.min(100,Number(e.target.value)||1)))}/></label><label>{t('work.color')} <input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label></div>
    <p className="dv-sheet-text">{t(action==='text'?'work.tapText':action==='draw'?'work.drawHint':'work.dragHint')}</p>
    <div className="dv-edit-page" style={{aspectRatio:`${size.width}/${size.height}`}}>
      <canvas ref={canvasRef}/><svg viewBox={`0 0 ${size.width} ${size.height}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{start.current=null;setDraft(null);}}>
        {[...marks,...(draft?[draft]:[])].map((m,i)=><g key={i}>
          {m.kind==='draw'&&<polyline points={m.points.map(([x,y])=>`${x*size.width},${y*size.height}`).join(' ')} fill="none" stroke={m.color} strokeWidth={m.size}/>}
          {['highlight','replace'].includes(m.kind)&&<rect x={m.x*size.width} y={m.y*size.height} width={m.w*size.width} height={m.h*size.height} fill={m.kind==='replace'?'white':m.color} opacity={m.kind==='replace'?1:0.32}/>}
          {['underline','strike'].includes(m.kind)&&(() => { const y = (m.kind === 'underline' ? m.y + m.h : m.y + m.h / 2) * size.height; return <line x1={m.x*size.width} y1={y} x2={(m.x+m.w)*size.width} y2={y} stroke={m.color} strokeWidth={Math.max(1.5,(m.size||14)/6)} strokeLinecap="round" />; })()}
          {['text','replace'].includes(m.kind)&&<text x={m.x*size.width} y={m.y*size.height} dominantBaseline="text-before-edge" fontSize={m.size} fill={m.color}>{String(m.text).split('\n').map((line,n)=><tspan key={n} x={m.x*size.width} dy={n?m.size*1.25:0}>{line}</tspan>)}</text>}
        </g>)}
      </svg>
    </div>
  </div>;
}
