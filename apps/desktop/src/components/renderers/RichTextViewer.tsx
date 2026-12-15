import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { PraxisSurface, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';

const styles = stylex.create({
  stage: {
    width: '100%',
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'auto',
  },
  card: {
    width: 'min(880px, 92%)',
    maxHeight: '86%',
    overflowY: 'auto',
  },
  richText: {
    color: praxisVars.textPrimary,
    fontSize: '13px',
    lineHeight: 1.65,
    wordBreak: 'break-word',
  },
  fallback: {
    margin: 0,
    whiteSpace: 'pre-wrap',
    fontFamily: praxisVars.fontMono,
    fontSize: '12px',
    lineHeight: 1.6,
    color: praxisVars.textSecondary,
  },
  muted: {
    fontSize: '11px',
    color: praxisVars.textMuted,
  },
});

const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripRtf(raw: string): string {
  return raw
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'[0-9a-fA-F]{2}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function odtNodeToHtml(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    return escapeHtml(node.nodeValue ?? '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const element = node as Element;
  const name = element.localName;
  if (name === 'annotation' || name === 'note' || name === 'sequence-decls') return '';
  const children = Array.from(element.childNodes).map(odtNodeToHtml).join('');
  switch (name) {
    case 'h': {
      const levelAttribute =
        element.getAttributeNS(TEXT_NS, 'outline-level') ??
        element.getAttribute('text:outline-level') ??
        '1';
      const level = Math.max(1, Math.min(6, Number(levelAttribute) || 1));
      return `<h${level}>${children}</h${level}>`;
    }
    case 'p':
      return `<p>${children}</p>`;
    case 'list':
      return `<ul>${children}</ul>`;
    case 'list-item':
      return `<li>${children}</li>`;
    case 'list-header':
      return `<li>${children}</li>`;
    case 'table':
      return `<table>${children}</table>`;
    case 'table-row':
      return `<tr>${children}</tr>`;
    case 'table-cell':
      return `<td>${children}</td>`;
    case 'table-header-rows':
      return `<thead>${children}</thead>`;
    case 'span':
    case 'tab':
      return name === 'tab' ? '&emsp;' : `<span>${children}</span>`;
    case 's':
      return ' ';
    case 'line-break':
      return '<br />';
    case 'a': {
      const href =
        element.getAttributeNS(XLINK_NS, 'href') ?? element.getAttribute('xlink:href') ?? '';
      if (!/^https?:\/\//i.test(href)) return children;
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${children}</a>`;
    }
    default:
      return children;
  }
}

function odtDocumentToHtml(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const parseError = doc.getElementsByTagName('parsererror')[0];
  if (parseError) throw new Error('ODT content.xml could not be parsed');
  const bodies = Array.from(doc.getElementsByTagName('*')).filter(
    (element) => element.localName === 'text',
  );
  const body = bodies.find((element) => element.childNodes.length > 0) ?? bodies[0];
  if (!body) throw new Error('ODT document body was not found');
  return Array.from(body.childNodes).map(odtNodeToHtml).join('');
}

const RichStage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div {...stylex.props(styles.stage)}>
    <div {...stylex.props(styles.card)}>
      <PraxisSurface variant="panel" padding="lg">
        {children}
      </PraxisSurface>
    </div>
  </div>
);

export const OdtViewer: React.FC<{ assetUrl: string }> = ({ assetUrl }) => {
  const [html, setHtml] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setHtml('');
    void (async () => {
      try {
        const [jszipMod, response] = await Promise.all([import('jszip'), fetch(assetUrl)]);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const zip = await jszipMod.default.loadAsync(await response.arrayBuffer());
        const content = zip.file('content.xml');
        if (!content) throw new Error('ODT package has no content.xml');
        const xml = await content.async('string');
        const rawHtml = odtDocumentToHtml(xml);
        const purifyMod = await import('dompurify');
        const sanitized = purifyMod.default.sanitize(rawHtml, {
          USE_PROFILES: { html: true },
        });
        if (alive) setHtml(sanitized);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl]);

  return (
    <RichStage>
      {loading ? (
        <PraxisText size="sm" color="secondary">Reading ODT document…</PraxisText>
      ) : error ? (
        <PraxisText size="sm" color="secondary">Could not render ODT: {error}</PraxisText>
      ) : html ? (
        <div
          {...stylex.props(styles.richText)}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <PraxisText size="sm" color="secondary">This ODT document has no readable text.</PraxisText>
      )}
    </RichStage>
  );
};

export const RtfViewer: React.FC<{ assetUrl: string | null; noteFallback: string }> = ({
  assetUrl,
  noteFallback,
}) => {
  const [html, setHtml] = useState('');
  const [fallback, setFallback] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setHtml('');
    setFallback('');
    void (async () => {
      try {
        let buffer: ArrayBuffer;
        if (assetUrl) {
          const response = await fetch(assetUrl);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          buffer = await response.arrayBuffer();
        } else {
          const encoded = new TextEncoder().encode(noteFallback);
          buffer = encoded.buffer.slice(
            encoded.byteOffset,
            encoded.byteOffset + encoded.byteLength,
          ) as ArrayBuffer;
        }
        const raw = new TextDecoder().decode(buffer);
        try {
          const mod = await import('rtf.js');
          const rtfjs = (
            mod as unknown as {
              RTFJS?: {
                Document: new (input: ArrayBuffer) => { render: () => Promise<HTMLElement[]> };
              };
            }
          ).RTFJS;
          if (rtfjs) {
            const documentModel = new rtfjs.Document(buffer);
            const elements = await documentModel.render();
            const holder = window.document.createElement('div');
            for (const element of elements) holder.appendChild(element);
            const purifyMod = await import('dompurify');
            const sanitized = purifyMod.default.sanitize(holder.innerHTML);
            if (alive) {
              setHtml(sanitized);
              return;
            }
          }
        } catch {
          // fall through to the plain-text fallback
        }
        if (alive) setFallback(stripRtf(raw));
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl, noteFallback]);

  return (
    <RichStage>
      {loading ? (
        <PraxisText size="sm" color="secondary">Rendering RTF document…</PraxisText>
      ) : error ? (
        <PraxisText size="sm" color="secondary">Could not render RTF: {error}</PraxisText>
      ) : html ? (
        <div
          {...stylex.props(styles.richText)}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : fallback ? (
        <pre {...stylex.props(styles.fallback)}>{fallback}</pre>
      ) : (
        <PraxisText size="sm" color="secondary">This RTF document has no readable text.</PraxisText>
      )}
    </RichStage>
  );
};
