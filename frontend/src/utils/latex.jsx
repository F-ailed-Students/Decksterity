import katex from 'katex';
import 'katex/dist/katex.min.css';

function renderMath(math, displayMode) {
  try {
    return katex.renderToString(math.trim(), {
      displayMode,
      throwOnError: false,
    });
  } catch {
    return null;
  }
}

function renderLine(line, keyPrefix) {
  const nodes = [];
  const inlinePattern = /\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  let match;
  let mathIndex = 0;

  while ((match = inlinePattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }

    const html = renderMath(match[1], false);
    if (html) {
      nodes.push(
        <span
          key={`${keyPrefix}-math-${mathIndex}`}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } else {
      nodes.push(match[0]);
    }

    mathIndex += 1;
    lastIndex = inlinePattern.lastIndex;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes;
}

function renderPlainText(text, keyPrefix, nodes) {
  if (!text) return;

  const lines = text.split('\n');
  lines.forEach((line, index) => {
    if (index > 0) {
      nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    }
    nodes.push(
      <span key={`${keyPrefix}-line-${index}`}>
        {renderLine(line, `${keyPrefix}-line-${index}`)}
      </span>
    );
  });
}

function renderText(text) {
  const value = text == null ? '' : String(text);
  const blockPattern = /\$\$([\s\S]*?)\$\$/g;
  const nodes = [];
  let lastIndex = 0;
  let match;
  let blockIndex = 0;
  let hasBlock = false;

  while ((match = blockPattern.exec(value)) !== null) {
    let before = value.slice(lastIndex, match.index);
    if (hasBlock && before.startsWith('\n')) {
      before = before.slice(1);
    }
    if (before.endsWith('\n')) {
      before = before.slice(0, -1);
    }
    renderPlainText(before, `text-${blockIndex}`, nodes);

    const html = renderMath(match[1], true);
    if (html) {
      nodes.push(
        <div
          key={`block-${blockIndex}`}
          className="katex-block"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } else {
      nodes.push(
        <div key={`block-${blockIndex}`} className="katex-error">
          {match[0]}
        </div>
      );
    }

    hasBlock = true;
    lastIndex = blockPattern.lastIndex;
    blockIndex += 1;
  }

  let rest = value.slice(lastIndex);
  if (hasBlock && rest.startsWith('\n')) {
    rest = rest.slice(1);
  }
  renderPlainText(rest, `text-${blockIndex}`, nodes);

  return nodes;
}

export { renderText };
