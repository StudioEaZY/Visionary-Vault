import type React from 'react';

declare const __VVAULT_NIGHTLY__: boolean;
declare const __APP_VERSION__: string;

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          alt?: string;
          poster?: string;
          'camera-controls'?: boolean;
          'auto-rotate'?: boolean;
          'shadow-intensity'?: string;
          'interaction-prompt'?: string;
        },
        HTMLElement
      >;
    }
  }
}
