import React from 'react';

/**
 * A small renderer for the privacy policy markdown (headings, paragraphs, bullet lists, tables,
 * rules, bold and inline code). HTML comments (TODO notes) are dropped. The policy is trusted
 * repo content, so no HTML is ever injected: every piece becomes a React element.
 */
export function renderPolicyMarkdown(markdown: string): React.JSX.Element[] {
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const blocks: React.JSX.Element[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const consumed = readBlock(lines, index, line, blocks);
    index += consumed;
  }

  return blocks;
}

function readBlock(
  lines: readonly string[],
  index: number,
  line: string,
  blocks: React.JSX.Element[],
): number {
  const key = `b${index}`;
  if (line.trim() === '') {
    return 1;
  }
  if (line.trim() === '---') {
    blocks.push(<hr key={key} />);

    return 1;
  }
  const heading = /^(#{1,3}) (.*)$/.exec(line);
  if (heading !== null) {
    blocks.push(renderHeading(key, (heading[1] ?? '#').length, heading[2] ?? ''));

    return 1;
  }
  if (line.startsWith('|')) {
    const rows = collect(lines, index, (l) => l.startsWith('|'));
    blocks.push(renderTable(key, rows));

    return rows.length;
  }
  if (line.startsWith('- ')) {
    const items = collect(lines, index, (l) => l.startsWith('- '));
    blocks.push(
      <ul key={key}>
        {items.map((item, i) => (
          <li key={i}>{renderInline(item.slice(2))}</li>
        ))}
      </ul>,
    );

    return items.length;
  }
  const paragraph = collect(lines, index, isParagraphLine);
  blocks.push(<p key={key}>{renderInline(paragraph.join(' '))}</p>);

  return paragraph.length;
}

function isParagraphLine(line: string): boolean {
  return line.trim() !== '' && !/^(#|\||- |---)/.test(line);
}

function collect(
  lines: readonly string[],
  start: number,
  accept: (line: string) => boolean,
): string[] {
  const out: string[] = [];
  for (let i = start; i < lines.length && accept(lines[i] ?? ''); i += 1) {
    out.push(lines[i] ?? '');
  }

  return out;
}

function renderHeading(key: string, level: number, text: string): React.JSX.Element {
  const content = renderInline(text);
  if (level === 1) {
    return <h1 key={key}>{content}</h1>;
  }
  if (level === 2) {
    return <h2 key={key}>{content}</h2>;
  }

  return <h3 key={key}>{content}</h3>;
}

function splitRow(row: string): string[] {
  return row
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function renderTable(key: string, rows: readonly string[]): React.JSX.Element {
  const [head, , ...body] = rows;

  return (
    <table key={key}>
      <thead>
        <tr>
          {splitRow(head ?? '').map((cell, i) => (
            <th key={i}>{renderInline(cell)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row, r) => (
          <tr key={r}>
            {splitRow(row).map((cell, c) => (
              <td key={c}>{renderInline(cell)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function renderInline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }

    return part;
  });
}
