// One small authored icon set: 16px grid, 1.5 stroke, square caps, to match the ruled forms.
import type { SVGProps } from 'react';

const base = (props: SVGProps<SVGSVGElement>) => ({
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'square' as const,
  strokeLinejoin: 'miter' as const,
  'aria-hidden': true,
  className: 'icon',
  ...props,
});

export const Check = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M3 8.5l3 3 7-7" /></svg>
);
export const Arrow = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M2.5 8h10M9 4.5L12.5 8 9 11.5" /></svg>
);
export const Alert = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M8 1.75L15 14H1L8 1.75z" /><path d="M8 6v4M8 11.75v.5" /></svg>
);
export const Info = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><rect x="1.75" y="1.75" width="12.5" height="12.5" /><path d="M8 7v4.5M8 4.5v.5" /></svg>
);
export const Redo = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M13 3v3.5H9.5" /><path d="M12.6 6.5A5 5 0 1 0 13 10" /></svg>
);
export const Pen = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M10.5 2.5l3 3L5 14H2v-3l8.5-8.5z" /></svg>
);
export const Download = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 13.5h11" /></svg>
);
export const Send = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M1.75 2.5h12.5v11H1.75z" /><path d="M1.75 3l6.25 5 6.25-5" /></svg>
);
export const Plus = (p: SVGProps<SVGSVGElement>) => (
  <svg {...base(p)}><path d="M8 2.5v11M2.5 8h11" /></svg>
);

/** A small spinning ring for a button whose action is running. */
export const Spinner = () => <span className="spinner" aria-hidden />;
