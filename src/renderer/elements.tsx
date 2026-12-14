import React, { useEffect, useId, useRef } from 'react';
import { api, Role, Act } from './model';
import { resolvePortrait, scaledPortrait, tilePosition, type AthleticPose, type Portrait, type PortraitTheme } from './portraits';
const symbols: Record<string, string> = {
  star: 'm12 2 3.1 6.4 7 1-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-1Z',
  gallery: 'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 12h18M12 3v18',
  plus: 'M12 5v14M5 12h14',
  search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  team: 'M5 20v-1a6 6 0 0 1 12 0v1M15 5a4 4 0 1 1 2 7M7 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0Z',
  repeat: 'M3 9a7 7 0 0 1 12-4l3 3m0-5v5h-5M21 15a7 7 0 0 1-12 4l-3-3m0 5v-5h5',
  plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v4',
  settings: 'M4 6h5m5 0h6M4 12h10m5 0h1M4 18h2m5 0h9M9 3v6m5 0v6m-8 0v6',
  panel: 'M3 4h18v16H3zM15 4v16',
  down: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  folder: 'M3 6h7l2 2h9v11H3z',
  book: 'M4 5h14a2 2 0 0 1 2 2v13H6a2 2 0 0 1-2-2ZM4 16h16',
  link: 'M8 8l2-2a5 5 0 0 1 7 7l-2 2M16 16l-2 2a5 5 0 0 1-7-7l2-2M9 15l6-6',
  laptop: 'M4 4h16v13H4ZM2 20h20',
  send: 'M12 20V4m-7 7 7-7 7 7',
  stop: 'M6 6h12v12H6z',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  chat: 'M3 4h18v13H9l-5 4v-4H3z',
  file: 'M5 3h10l4 4v14H5zM14 3v6h5',
  branch: 'M7 5v14m0-4c8 0 10-2 10-8M5 3h4v4H5zm10 0h4v4h-4zM5 18h4v4H5z',
  cube: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10',
  check: 'm4 12 5 5L20 6',
  close: 'm6 6 12 12M6 18 18 6',
  clip: 'm8 13 7-7a3 3 0 0 1 4 4L9 20a5 5 0 0 1-7-7L13 2',
  terminal: 'M3 4h18v16H3ZM7 9l3 3-3 3m5 0h4',
  layers: 'm2 8 10-6 10 6-10 6zM3 13l9 5 9-5m-18 5 9 5 9-5',
  shield: 'M12 2l8 3v7c0 5-4 8-8 10-4-2-8-5-8-10V5z',
  clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 4v6l4 2',
  bolt: 'm14 2-10 12h7l-1 8 10-13h-7z',
  menu: 'M3 6h18M3 12h18M3 18h18',
  globe: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20ZM3 12h18M12 2c-5 6-5 14 0 20 5-6 5-14 0-20Z',
  copy: 'M8 8h13v13H8zM4 16H2V2h14v2',
  tag: 'M3 3h8l10 10-8 8L3 11z',
  crop: 'M6 3v15h15M3 6h15v15',
  quote: 'M4 13h5v6H3v-6c0-4 2-7 6-8m7 8h5v6h-6v-6c0-4 2-7 6-8',
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={symbols[name]} />
    </svg>
  );
}
export function IB({
  icon,
  label,
  onClick,
  disabled = false,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button className="ib" disabled={disabled} title={label} aria-label={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}
export function Mark() {
  return (
    <span className="brandmark" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}
export const PortraitContext = React.createContext<{theme: PortraitTheme; compact: boolean; athleticPose: AthleticPose}>({
  theme: 'animals', compact: true, athleticPose: 'wide',
});
export function Avatar({ role, size = 30 }: { role?: Role; size?: number }) {
  const { theme, compact } = React.useContext(PortraitContext);
  return <PortraitImage portrait={scaledPortrait(resolvePortrait(role, theme), size, compact)} size={size} />;
}
export function PortraitImage({ portrait, size, tooltip = true }: { portrait: Portrait; size: number; tooltip?: boolean }) {
  const { athleticPose } = React.useContext(PortraitContext);
  const tile = tilePosition(portrait, size, athleticPose);
  return (
    <span
      aria-hidden="true"
      className="avatar"
      data-theme={portrait.theme}
      data-sheet={tile.sheet}
      data-portrait={portrait.key}
      title={tooltip ? portrait.label : ''}
      style={{
        width: size,
        height: size,
        backgroundPosition: tile.position,
      }}
    />
  );
}
export function Modal({
  title,
  headerActions,
  children,
  close,
  wide = false,
}: {
  title: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    heading = useId();
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={'modal' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (
          e.target === ref.current &&
          !(
            e.clientX >= ref.current!.getBoundingClientRect().left &&
            e.clientX <= ref.current!.getBoundingClientRect().right &&
            e.clientY >= ref.current!.getBoundingClientRect().top &&
            e.clientY <= ref.current!.getBoundingClientRect().bottom
          )
        )
          close();
      }}
    >
      <header>
        <h2 id={heading}>{title}</h2>
        {headerActions}
        <IB icon="close" label="关闭" onClick={close} />
      </header>
      {children}
    </dialog>
  );
}
export const LocalPreviewContext = React.createContext<((url: string) => void) | null>(null);
function Inline({ text, act }: { text: string; act: Act }) {
  const previewLocal = React.useContext(LocalPreviewContext);
  return (
    <>
      {text.split(/(\x60[^\x60]+\x60|\*\*[^*]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s\x60<>"'，。！？；（）)]+)/g).map((part, i) => {
        const code = part.startsWith('\x60') && part.endsWith('\x60');
        const inlineText = code ? part.slice(1, -1) : part;
        const clean = inlineText.replace(/[.,;:!?]+$/, '');
        const bare = /^https?:\/\//i.test(clean) && URL.parse(clean);
        if (bare && previewLocal && !bare.username && !bare.password && ['127.0.0.1','localhost','[::1]'].includes(bare.hostname)) {
          return <React.Fragment key={i}><button className="inlineLink" title="在工作台预览" onClick={() => previewLocal(bare.href)}>
            {code ? <code>{clean}</code> : clean}</button>{inlineText.slice(clean.length)}</React.Fragment>;
        }
        if (code) return <code key={i}>{inlineText}</code>;
        if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
        const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
        return link ? (
          <button
            key={i}
            className="inlineLink"
            onClick={() => {
              const url = URL.parse(link[2]);
              if (url && previewLocal && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
                previewLocal(url.href);
              else void act(() => api('link.open', { url: link[2] }));
            }}
          >
            {link[1]}
          </button>
        ) : (
          part
        );
      })}
    </>
  );
}
function CodeBlock({ text, language, act }: { text: string; language: string; act: Act }) {
  const [copied, setCopied] = React.useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  return <div className="codeBlock">
    <div><small>{language}</small>
      <button title="复制代码" aria-label="复制代码" onClick={() => void act(async () => {
        await api('clipboard.copyText', { text }); setCopied(true);
      })}><Icon name={copied ? 'check' : 'copy'} size={13} /><span aria-live="polite">{copied ? '已复制' : '复制'}</span></button>
    </div>
    <pre><code>{text}</code></pre>
  </div>;
}

function cells(line: string) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

export function Markdown({ text, act }: { text: string; act: Act }) {
  const lines = text.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], start = i;
    const fence = line.match(/^\s{0,3}(\x60{3,}|~{3,})(.*)$/);
    if (fence) {
      const code: string[] = [];
      while (++i < lines.length) {
        const s = lines[i].trim();
        if (s.length >= fence[1].length && [...s].every(char => char === fence[1][0])) break;
        code.push(lines[i]);
      }
      blocks.push(<CodeBlock key={start} language={fence[2].trim().split(/\s+/)[0]} text={code.join('\n')} act={act} />);
      continue;
    }
    if (!line.trim()) continue;
    const next = lines[i + 1] || '';
    if (line.includes('|') && next.includes('-') && next.includes('|')) {
      const headers = cells(line), rules = cells(next);
      if (headers.length === rules.length && rules.every(r => /^:?-{3,}:?$/.test(r))) {
        const align = rules.map(r => r.endsWith(':') ? r.startsWith(':') ? 'center' : 'right' : 'left');
        const rows: string[][] = [];
        i++;
        while (i + 1 < lines.length && lines[i + 1].includes('|') && !/^\s*(?:\x60{3}|~{3})/.test(lines[i + 1])) rows.push(cells(lines[++i]));
        blocks.push(<div className="mdTable" key={start}><table>
          <thead><tr>{headers.map((h, col) => <th key={col} scope="col" style={{textAlign:align[col]}}><Inline text={h} act={act} /></th>)}</tr></thead>
          <tbody>{rows.map((row, n) => <tr key={n}>{headers.map((_, col) =>
            <td key={col} style={{textAlign:align[col]}}><Inline text={row[col] || ''} act={act} /></td>)}</tr>)}</tbody>
        </table></div>);
        continue;
      }
    }
    const heading = line.match(/^#{1,6}\s+(.+)/);
    const item = line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.+)/);
    if (heading) blocks.push(<h3 key={i}><Inline text={heading[1]} act={act} /></h3>);
    else if (item) {
      const ordered = Boolean(item[2]), list = [item[3]];
      const following = ordered ? /^\s*\d+\.\s+(.+)/ : /^\s*[-*+]\s+(.+)/;
      let match;
      while (i + 1 < lines.length && (match = following.exec(lines[i + 1]))) { list.push(match[1]); i++; }
      const items = list.map((value, j) => <li key={j}><Inline text={value} act={act} /></li>);
      blocks.push(ordered ? <ol key={start} start={Number(item[2])}>{items}</ol> : <ul key={start}>{items}</ul>);
    } else blocks.push(<p key={i}><Inline text={line} act={act} /></p>);
  }
  return <div className="markdown">{blocks}</div>;
}
