const STATE_PLAINTEXT = Symbol('plaintext');
const STATE_HTML = Symbol('html');
const STATE_COMMENT = Symbol('comment');

function striptags(html = '') {
  // if not string, then safely return an empty string
  if (typeof html !== 'string' && !(html instanceof String)) {
    return '';
  }
  let state = STATE_PLAINTEXT;
  let tag_buffer = '';
  let depth = 0;
  let in_quote_char = '';
  let output = '';
  const { length } = html;
  for (let idx = 0; idx < length; idx++) {
    const char = html[idx];
    if (state === STATE_PLAINTEXT) {
      switch (char) {
        case '<':
          state = STATE_HTML;
          tag_buffer = tag_buffer + char;
          break;
        default:
          output += char;
          break;
      }
    }
    else if (state === STATE_HTML) {
      switch (char) {
        case '<':
          // ignore '<' if inside a quote
          if (in_quote_char)
            break;
          // we're seeing a nested '<'
          depth++;
          break;
        case '>':
          // ignore '>' if inside a quote
          if (in_quote_char) {
            break;
          }
          // something like this is happening: '<<>>'
          if (depth) {
            depth--;
            break;
          }
          // this is closing the tag in tag_buffer
          in_quote_char = '';
          state = STATE_PLAINTEXT;
          // tag_buffer += '>';
          tag_buffer = '';
          break;
        case '"':
        case '\'':
          // catch both single and double quotes
          if (char === in_quote_char) {
            in_quote_char = '';
          }
          else {
            in_quote_char = in_quote_char || char;
          }
          tag_buffer = tag_buffer + char;
          break;
        case '-':
          if (tag_buffer === '<!-') {
            state = STATE_COMMENT;
          }
          tag_buffer = tag_buffer + char;
          break;
        case ' ':
        case '\n':
          if (tag_buffer === '<') {
            state = STATE_PLAINTEXT;
            output += '< ';
            tag_buffer = '';
            break;
          }
          tag_buffer = tag_buffer + char;
          break;
        default:
          tag_buffer = tag_buffer + char;
          break;
      }
    }
    else if (state === STATE_COMMENT) {
      switch (char) {
        case '>':
          if (tag_buffer.slice(-2) === '--') {
            // close the comment
            state = STATE_PLAINTEXT;
          }
          tag_buffer = '';
          break;
        default:
          tag_buffer = tag_buffer + char;
          break;
      }
    }
  }
  return output;
}

class LocalSearch {
  constructor({
    path = '',
    unescape = false,
    top_n_per_article = 1
  }) {
    this.path = path;
    this.unescape = unescape;
    this.top_n_per_article = top_n_per_article;
    this.isfetched = false;
    this.datas = null;
  }

  getIndexByWord(words, text, caseSensitive = false) {
    const index = [];
    const included = new Set();

    if (!caseSensitive) {
      text = text.toLowerCase();
    }
    words.forEach(word => {
      if (this.unescape) {
        const div = document.createElement('div');
        div.innerText = word;
        word = div.innerHTML;
      }
      const wordLen = word.length;
      if (wordLen === 0) return;
      let startPosition = 0;
      let position = -1;
      if (!caseSensitive) {
        word = word.toLowerCase();
      }
      while ((position = text.indexOf(word, startPosition)) > -1) {
        index.push({ position, word });
        included.add(word);
        startPosition = position + wordLen;
      }
    });
    // Sort index by position of keyword
    index.sort((left, right) => {
      if (left.position !== right.position) {
        return left.position - right.position;
      }
      return right.word.length - left.word.length;
    });
    return [index, included];
  }

  // Merge hits into slices
  mergeIntoSlice(start, end, index) {
    let item = index[0];
    let { position, word } = item;
    const hits = [];
    const count = new Set();
    while (position + word.length <= end && index.length !== 0) {
      count.add(word);
      hits.push({
        position,
        length: word.length
      });
      const wordEnd = position + word.length;

      // Move to next position of hit
      index.shift();
      while (index.length !== 0) {
        item = index[0];
        position = item.position;
        word = item.word;
        if (wordEnd > position) {
          index.shift();
        } else {
          break;
        }
      }
    }
    return {
      hits,
      start,
      end,
      count: count.size
    };
  }

  // Highlight title and content
  highlightKeyword(val, slice) {
    let result = '';
    let index = slice.start;
    for (const { position, length } of slice.hits) {
      result += val.substring(index, position);
      index = position + length;
      result += `<mark class="search-keyword">${val.substr(position, length)}</mark>`;
    }
    result += val.substring(index, slice.end);
    return result;
  }

  getResultItems(keywords) {
    const resultItems = [];
    this.datas.forEach(({ title, content, url }) => {
      // The number of different keywords included in the article.
      const [indexOfTitle, keysOfTitle] = this.getIndexByWord(keywords, title);
      const [indexOfContent, keysOfContent] = this.getIndexByWord(keywords, content);
      const includedCount = new Set([...keysOfTitle, ...keysOfContent]).size;

      // Show search results
      const hitCount = indexOfTitle.length + indexOfContent.length;
      if (hitCount === 0) return;

      const slicesOfTitle = [];
      if (indexOfTitle.length !== 0) {
        slicesOfTitle.push(this.mergeIntoSlice(0, title.length, indexOfTitle));
      }

      let slicesOfContent = [];
      while (indexOfContent.length !== 0) {
        const item = indexOfContent[0];
        const { position } = item;
        // Cut out 100 characters. The maxlength of .search-input is 80.
        const start = Math.max(0, position - 20);
        const end = Math.min(content.length, position + 80);
        slicesOfContent.push(this.mergeIntoSlice(start, end, indexOfContent));
      }

      // Sort slices in content by included keywords' count and hits' count
      slicesOfContent.sort((left, right) => {
        if (left.count !== right.count) {
          return right.count - left.count;
        } else if (left.hits.length !== right.hits.length) {
          return right.hits.length - left.hits.length;
        }
        return left.start - right.start;
      });

      // Select top N slices in content
      const upperBound = parseInt(this.top_n_per_article, 10);
      if (upperBound >= 0) {
        slicesOfContent = slicesOfContent.slice(0, upperBound);
      }

      let resultItem = '';

      url = new URL(url, location.origin);
      url.searchParams.append('highlight', keywords.join(' '));

      if (slicesOfTitle.length !== 0) {
        resultItem += `<li><a href="${url.href}" class="search-result-title">${this.highlightKeyword(title, slicesOfTitle[0])}</a>`;
      } else {
        resultItem += `<li><a href="${url.href}" class="search-result-title">${title}</a>`;
      }

      slicesOfContent.forEach(slice => {
        resultItem += `<a href="${url.href}"><p class="search-result">${this.highlightKeyword(content, slice)}...</p></a>`;
      });

      resultItem += '</li>';
      resultItems.push({
        item: resultItem,
        id  : resultItems.length,
        hitCount,
        includedCount
      });
    });
    return resultItems;
  }

  fetchData() {
    const isXml = !this.path.endsWith('json');
    fetch(this.path)
      .then(response => response.text())
      .then(res => {
        // Get the contents from search data
        this.isfetched = true;
        this.datas = isXml ? [...new DOMParser().parseFromString(res, 'text/xml').querySelectorAll('entry')].map(element => ({
          title  : element.querySelector('title').textContent,
          content: element.querySelector('content').textContent,
          url    : element.querySelector('url').textContent
        })) : JSON.parse(res);
        // Only match articles with non-empty titles
        this.datas = this.datas.filter(data => data.title).map(data => {
          data.title = data.title.trim();
          data.content = data.content ? striptags(data.content.trim()) : '';
          data.url = decodeURIComponent(data.url).replace(/\/{2,}/g, '/');
          return data;
        });
        // Remove loading animation
        window.dispatchEvent(new Event('search:loaded'));
      });
  }

  // Highlight by wrapping node in mark elements with the given class name
  highlightText(node, slice, className) {
    const val = node.nodeValue;
    let index = slice.start;
    const children = [];
    for (const { position, length } of slice.hits) {
      const text = document.createTextNode(val.substring(index, position));
      index = position + length;
      const mark = document.createElement('mark');
      mark.className = className;
      mark.appendChild(document.createTextNode(val.substr(position, length)));
      children.push(text, mark);
    }
    node.nodeValue = val.substring(index, slice.end);
    children.forEach(element => {
      node.parentNode.insertBefore(element, node);
    });
  }

  // Highlight the search words provided in the url in the text
  highlightSearchWords(body) {
    const params = new URL(location.href).searchParams.get('highlight');
    const keywords = params ? params.split(' ') : [];
    if (!keywords.length || !body) return;
    const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, null);
    const allNodes = [];
    while (walk.nextNode()) {
      if (!walk.currentNode.parentNode.matches('button, select, textarea, .mermaid')) allNodes.push(walk.currentNode);
    }
    allNodes.forEach(node => {
      const [indexOfNode] = this.getIndexByWord(keywords, node.nodeValue);
      if (!indexOfNode.length) return;
      const slice = this.mergeIntoSlice(0, node.nodeValue.length, indexOfNode);
      this.highlightText(node, slice, 'search-keyword');
    });
  }
}

/* global LocalSearch */
// Additions to hexo-generator-searchdb's LocalSearch, appended to its browser build by
// scripts/vendor-local.js:
//   1. searching for an alias (k8s) also finds the usual spelling (kubernetes);
//   2. posts with the keywords in the title are listed first;
//   3. "<" in a title, such as Optional<T>, is shown instead of being read as a tag.
(function() {
  const ALIASES = {
    k8s   : ['kubernetes'],
    vscode: ['vs code', 'visual studio code'],
    csharp: ['c#'],
    js    : ['javascript'],
    ts    : ['typescript'],
    oom   : ['outofmemory'],
    '線程'  : ['執行緒'],
    '多線程' : ['多執行緒'],
    '內存'  : ['記憶體'],
    '數據庫' : ['資料庫'],
    '服務器' : ['伺服器'],
    '緩存'  : ['快取'],
    '網絡'  : ['網路']
  };
  const proto = LocalSearch.prototype;
  const search = proto.getResultItems;
  const highlight = proto.highlightKeyword;
  const query = words => new URLSearchParams({ highlight: words.join(' ') }).toString();
  const isWordChar = c => /[a-z0-9]/.test(c || '');

  // "js" should count for "Node js" but not for "JSON"; Chinese has no word boundaries.
  const hasWord = (text, word) => {
    let i = -1;
    while ((i = text.indexOf(word, i + 1)) > -1) {
      const cutsStart = isWordChar(word[0]) && isWordChar(text[i - 1]);
      const cutsEnd = isWordChar(word[word.length - 1]) && isWordChar(text[i + word.length]);
      if (!cutsStart && !cutsEnd) return true;
    }
    return false;
  };

  proto.getResultItems = function(keywords) {
    const groups = [...new Set(keywords)].filter(Boolean).map(k => [k].concat(Object.hasOwn(ALIASES, k) ? ALIASES[k] : []));
    const words = [...new Set(groups.flat())];
    // The article page splits this list on spaces, so "visual studio code" would mark every "code".
    const marked = words.filter(w => !w.includes(' '));
    const all = this.datas;
    const results = [];
    try {
      all.forEach((data, id) => {
        this.datas = [data];
        const [result] = search.call(this, words);
        if (!result) return;
        const title = data.title.toLowerCase();
        const text = title + '\n' + data.content.toLowerCase();
        const inTitle = groups.filter(g => g.some(w => hasWord(title, w))).length;
        result.id = id;
        result.item = result.item.split(query(words)).join(query(marked))
          .replace(`>${data.title}</a>`, () => `>${data.title.replace(/</g, '&lt;')}</a>`);
        // The theme sorts by includedCount, then hitCount, then id.
        result.includedCount = groups.filter(g => g.some(w => text.includes(w))).length;
        result.hitCount += inTitle * 100000;
        results.push(result);
      });
    } finally {
      this.datas = all;
    }
    return results;
  };

  proto.highlightKeyword = function(val, slice) {
    return highlight.call(this, val, slice).replace(/<(?!\/?mark\b)/g, '&lt;');
  };
})();
