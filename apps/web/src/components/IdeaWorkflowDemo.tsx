import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Lightbulb, Link2, RotateCcw } from 'lucide-react';
import './idea-workflow-demo.css';

const stages = [
  {
    id: 'idea', label: 'Ide',
    caption: 'Mulai dengan satu topik, lalu tambahkan pertanyaan di sekitarnya.',
    people: 'Siapa yang diajak?', material: 'Apa yang dibahas?',
    peopleNote: 'Peserta yang cocok', materialNote: 'Topik untuk dipelajari',
  },
  {
    id: 'steps', label: 'Langkah',
    caption: 'Pecah topik menjadi langkah kecil yang saling terhubung.',
    people: 'Tentukan peserta', material: 'Siapkan materi',
    peopleNote: 'Daftar calon peserta', materialNote: 'Bahan dan catatan',
  },
  {
    id: 'share', label: 'Siap dibagikan',
    caption: 'Susun rencana yang dapat dibaca bersama lewat tautan peta.',
    people: 'Tentukan peserta', material: 'Siapkan materi',
    peopleNote: 'Daftar calon peserta', materialNote: 'Bahan dan catatan',
  },
] as const;

export interface IdeaWorkflowDemoProps {
  compact?: boolean;
  paused?: boolean;
}

interface NodeBox { x: number; y: number; width: number; height: number }
interface SceneGeometry { width: number; height: number; nodes: Record<string, NodeBox> }

function connectionPath(source: NodeBox, target: NodeBox): string {
  if (target.y >= source.y + source.height - 4) {
    const start = { x: source.x + source.width / 2, y: source.y + source.height - 8 };
    const end = { x: target.x + target.width / 2, y: target.y + 8 };
    const middle = (start.y + end.y) / 2;
    return `M ${start.x} ${start.y} C ${start.x} ${middle} ${end.x} ${middle} ${end.x} ${end.y}`;
  }
  const start = { x: source.x + source.width - 8, y: source.y + source.height / 2 };
  const end = { x: target.x + 8, y: target.y + target.height / 2 };
  const middle = (start.x + end.x) / 2;
  return `M ${start.x} ${start.y} C ${middle} ${start.y} ${middle} ${end.y} ${end.x} ${end.y}`;
}

export function IdeaWorkflowDemo({ compact = false, paused = false }: IdeaWorkflowDemoProps) {
  const [stage, setStage] = useState(compact ? 2 : 0);
  const [replay, setReplay] = useState(0);
  const sceneRef = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<SceneGeometry>({ width: 1000, height: 480, nodes: {} });
  const captionId = useId();
  const active = stages[stage]!;

  useLayoutEffect(() => {
    const art = artRef.current;
    if (!art) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const bounds = art.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const nodes: Record<string, NodeBox> = {};
      for (const element of art.querySelectorAll<HTMLElement>('[data-idea-node]')) {
        const rect = element.getBoundingClientRect();
        nodes[element.dataset.ideaNode!] = { x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height };
      }
      const next = { width: bounds.width, height: bounds.height, nodes };
      setGeometry((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(art);
    art.querySelectorAll('[data-idea-node]').forEach((node) => observer?.observe(node));
    void document.fonts?.ready.then(measure);
    return () => { cancelled = true; observer?.disconnect(); };
  }, [compact, replay, stage]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const demo = scene.closest('figure');
    let frame: number | null = null;
    let point = { x: 0, y: 0 };
    const fine = typeof window.matchMedia === 'function' ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
    const reduced = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const reset = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      point = { x: 0, y: 0 };
      scene.style.setProperty('--idea-pointer-x', '0px');
      scene.style.setProperty('--idea-pointer-y', '0px');
    };
    const enabled = () => {
      const focused = document.activeElement;
      const keyboardFocus = focused instanceof Element && demo?.contains(focused) && focused.matches(':focus-visible');
      return Boolean(fine?.matches && !reduced?.matches && !paused && !keyboardFocus && document.visibilityState !== 'hidden' && typeof window.requestAnimationFrame === 'function');
    };
    const move = (event: PointerEvent) => {
      if (!enabled() || event.pointerType === 'touch') { reset(); return; }
      const bounds = scene.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      point = {
        x: Math.max(-8, Math.min(8, ((event.clientX - bounds.left) / bounds.width - 0.5) * 16)),
        y: Math.max(-8, Math.min(8, ((event.clientY - bounds.top) / bounds.height - 0.5) * 16)),
      };
      const magnitude = Math.hypot(point.x, point.y);
      if (magnitude > 8) point = { x: point.x * 8 / magnitude, y: point.y * 8 / magnitude };
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!enabled()) { reset(); return; }
        scene.style.setProperty('--idea-pointer-x', `${Math.trunc(point.x * 100) / 100}px`);
        scene.style.setProperty('--idea-pointer-y', `${Math.trunc(point.y * 100) / 100}px`);
      });
    };
    const visibility = () => { if (document.visibilityState === 'hidden') reset(); };
    reset();
    scene.addEventListener('pointermove', move);
    scene.addEventListener('pointerleave', reset);
    demo?.addEventListener('focusin', reset);
    demo?.addEventListener('keydown', reset);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', visibility);
    fine?.addEventListener?.('change', reset);
    reduced?.addEventListener?.('change', reset);
    return () => {
      reset();
      scene.removeEventListener('pointermove', move);
      scene.removeEventListener('pointerleave', reset);
      demo?.removeEventListener('focusin', reset);
      demo?.removeEventListener('keydown', reset);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', visibility);
      fine?.removeEventListener?.('change', reset);
      reduced?.removeEventListener?.('change', reset);
    };
  }, [paused]);

  return (
    <figure className={`idea-workflow-demo${compact ? ' idea-workflow-demo-compact' : ''}`} data-step={active.id} data-compact={compact} data-paused={paused}>
      <figcaption className="idea-workflow-heading">
        <span>Contoh interaktif</span>
        <span className="idea-workflow-counter" aria-hidden="true">{stage + 1} / {stages.length}</span>
      </figcaption>

      <div className="idea-workflow-stages" role="group" aria-label="Tahap contoh alur ide">
        {stages.map((item, index) => <button key={item.id} type="button" aria-pressed={stage === index} onClick={() => setStage(index)}><span aria-hidden="true">{index + 1}</span>{item.label}</button>)}
      </div>

      <div ref={sceneRef} className="idea-workflow-scene" aria-describedby={captionId}>
        <div ref={artRef} key={`${active.id}:${replay}`} className="idea-workflow-art">
          <svg className="idea-workflow-connections" viewBox={`0 0 ${geometry.width} ${geometry.height}`} preserveAspectRatio="none" aria-hidden="true">
            {[['root', 'people', 'M 410 200 C 540 200 515 110 650 110'], ['root', 'material', 'M 410 200 C 540 200 515 280 650 280'], ...(stage === 2 ? [['material', 'share', 'M 820 300 C 820 380 740 380 740 400']] : [])].map(([source, target, fallback]) => <path key={`${source}-${target}`} data-idea-edge={`${source}-${target}`} d={geometry.nodes[source!] && geometry.nodes[target!] ? connectionPath(geometry.nodes[source!]!, geometry.nodes[target!]!) : fallback} />)}
          </svg>

          <article className="idea-workflow-node idea-workflow-root" data-idea-node="root">
            <span className="idea-workflow-node-kind"><Lightbulb size={18} aria-hidden="true" />Satu topik</span>
            <strong>Lokakarya ide</strong>
            <span>Belajar sesuatu, bersama.</span>
          </article>
          <div className="idea-workflow-branches">
            <article className="idea-workflow-node idea-workflow-people" data-idea-node="people">
              <span className="idea-workflow-node-kind">{stage === 0 ? 'Pertanyaan awal' : 'Langkah pertama'}</span>
              <strong>{active.people}</strong><span>{active.peopleNote}</span>
            </article>
            <article className="idea-workflow-node idea-workflow-material" data-idea-node="material">
              <span className="idea-workflow-node-kind">{stage === 0 ? 'Pertanyaan awal' : 'Langkah berikutnya'}</span>
              <strong>{active.material}</strong><span>{active.materialNote}</span>
            </article>
          </div>
          <div className="idea-workflow-share-slot">{stage === 2 && <article className="idea-workflow-share" data-idea-node="share"><Link2 size={19} aria-hidden="true" /><span><strong>Bagikan rencananya</strong><span>Tautan baca untuk membuka peta</span></span><ArrowUpRight size={20} aria-hidden="true" /></article>}</div>
        </div>
      </div>

      <div className="idea-workflow-footer">
        <p id={captionId} aria-live="polite" aria-atomic="true">{active.caption}</p>
        <button type="button" className="idea-workflow-replay" onClick={() => { setStage(0); setReplay((value) => value + 1); }}><RotateCcw size={16} aria-hidden="true" />Ulangi contoh</button>
      </div>
      <p className="idea-workflow-local-note">Ilustrasi alur. Contoh ini tidak menyimpan perubahan atau membuat tautan.</p>
    </figure>
  );
}
