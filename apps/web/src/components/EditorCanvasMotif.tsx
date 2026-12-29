import { useId } from 'react';
import './editor-canvas-motif.css';

export function EditorCanvasMotif() {
  const id = useId().replaceAll(':', '');
  const maskId = `editor-arabic-motif-mask-${id}`;
  const patternId = `editor-arabic-motif-dots-${id}`;

  return (
    <div className="editor-canvas-motif" data-editor-canvas-motif="" aria-hidden="true">
      <svg width="100%" height="100%" focusable="false" aria-hidden="true">
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%" style={{ maskType: 'alpha' }}>
            <text className="editor-canvas-motif-text" x="50%" y="42%" textAnchor="middle" dominantBaseline="central" direction="rtl" unicodeBidi="isolate" lang="ar" fill="white">لا إله إلا الله</text>
          </mask>
          <pattern id={patternId} patternUnits="userSpaceOnUse" width="5" height="5">
            <circle className="editor-canvas-motif-dot" cx="2.5" cy="2.5" r="1.25" />
          </pattern>
        </defs>
        <g mask={`url(#${maskId})`}>
          <rect width="100%" height="100%" fill="var(--map-canvas-bg)" />
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </g>
      </svg>
    </div>
  );
}
