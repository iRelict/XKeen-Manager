const highlightWrapper = document.createElement('div');
highlightWrapper.id = 'highlight-wrapper';

const highlightLayer = document.createElement('pre');
highlightLayer.id = 'json-highlight';
highlightLayer.setAttribute('aria-hidden', 'true');

editorText.parentNode.insertBefore(highlightWrapper, editorText);
highlightWrapper.append(highlightLayer, editorText);

editorText.setAttribute('wrap', 'off');

const highlightStyle = document.createElement('style');

highlightStyle.textContent = `
    #highlight-wrapper {
        position:relative;
        height:55vh;
        margin-top:14px;
    }
    #json-highlight, #config-text {
        position:absolute;
        inset:0;
        width:100%;
        height:100%;
        margin:0;
        padding:14px;
        border:1px solid #435368;
        border-radius:7px;
        font:14px/1.5 monospace;
        font-variant-ligatures:none;
        white-space:pre;
        tab-size:4;
        box-sizing:border-box;
    }
    #json-highlight {
        color:#cfd9e7;
        background:#101720;
        pointer-events:none;
        overflow:hidden;
    }
    #config-text {
        color:transparent;
        caret-color:white;
        background:transparent;
        resize:none;
        overflow:auto;
    }
    #config-text::placeholder {
        color:#738497;
    }
    #config-text::selection {
        color:transparent;
        background:#2878bf77;
    }
    #config-text:focus {
        border-color:#2996f3;
    }
    .json-key {color:#84c9ff}
    .json-string {color:#a7dca0}
    .json-number {color:#efbd76}
    .json-literal {color:#d7a4ff}
`;

document.head.appendChild(highlightStyle);

function refreshJsonHighlight() {
    const source = editorText.value;

    highlightLayer.replaceChildren();

    if (!/^\s*[\{\[]/.test(source)) {
        highlightLayer.textContent = source;
        return;
    }

    const pattern =
        /"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;

    let last = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
        highlightLayer.append(
            document.createTextNode(source.slice(last, match.index))
        );

        const span = document.createElement('span');
        const token = match[0];

        if (token.startsWith('"')) {
            span.className = /^\s*:/.test(source.slice(pattern.lastIndex))
                ? 'json-key'
                : 'json-string';
        } else if (['true','false','null'].includes(token)) {
            span.className = 'json-literal';
        } else {
            span.className = 'json-number';
        }

        span.textContent = token;
        highlightLayer.appendChild(span);

        last = pattern.lastIndex;
    }

    highlightLayer.append(
        document.createTextNode(source.slice(last) + '\n')
    );

    syncHighlight();
}

function syncHighlight() {
    highlightLayer.scrollTop = editorText.scrollTop;
    highlightLayer.scrollLeft = editorText.scrollLeft;
}

editorText.addEventListener('input', refreshJsonHighlight);
editorText.addEventListener('scroll', syncHighlight);

refreshJsonHighlight();
