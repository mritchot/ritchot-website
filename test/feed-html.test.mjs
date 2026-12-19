import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toHtml } from 'hast-util-to-html';
import { escapeXml, feedHtml } from '../src/lib/feed-html.ts';
import rehypeSidenotes from '../src/lib/rehype-sidenotes.ts';

const SITE = 'https://ritchot.me';
const PAGE = 'https://ritchot.me/writing/example/';

test('strips the injected sidenote copy, keeps the endnote text', () => {
  const html =
    '<p>Watching it<sup><a href="#user-content-fn-1">1</a></sup>' +
    '<small class="sidenote"><sup>1</sup> The note.</small>, it felt.</p>' +
    '<section data-footnotes><p>The note.</p></section>';
  const out = feedHtml(html, SITE, PAGE);
  assert.ok(!out.includes('sidenote'));
  assert.ok(out.includes(', it felt.'));
  assert.equal(out.match(/The note\./g).length, 1);
});

test('a chart figure goes back to its PNG, absolutized, keeping the caption', () => {
  const html =
    '<p>Before.</p><figure class="chart" role="img" aria-label="A &#x22;b&#x22;" ' +
    'data-fallback-src="/images/writing/x.png" data-fallback-alt="A &#x22;b&#x22;">' +
    '<div class="chart-title">T</div><svg viewBox="0 0 1 1"><rect></rect></svg>' +
    '<figcaption>Cap</figcaption></figure><p>After.</p>';
  assert.equal(
    feedHtml(html, SITE, PAGE),
    '<p>Before.</p><figure><img src="https://ritchot.me/images/writing/x.png" alt="A &#x22;b&#x22;">' +
      '<figcaption>Cap</figcaption></figure><p>After.</p>',
  );
});

test('a chart figure whose alt text holds ">" still goes back to its PNG', () => {
  const html =
    '<figure class="chart" role="img" aria-label="Gains > 50% &#x26; up" ' +
    'data-fallback-src="/images/writing/x.png" data-fallback-alt="Gains > 50% &#x26; up">' +
    '<svg><rect></rect></svg><figcaption>Cap</figcaption></figure>';
  assert.equal(
    feedHtml(html, SITE, PAGE),
    '<figure><img src="https://ritchot.me/images/writing/x.png" alt="Gains > 50% &#x26; up">' +
      '<figcaption>Cap</figcaption></figure>',
  );
});

test('strips a sidenote copy whose content spans lines and elements', () => {
  const html = '<p>x<small class="sidenote"><sup>1</sup> a\n<a href="/y">b</a> c</small>y</p>';
  assert.equal(feedHtml(html, SITE, PAGE), '<p>xy</p>');
});

test('strips every sidenote copy in a paragraph, not only the first', () => {
  const html =
    '<p>a<small class="sidenote"><sup>1</sup> one</small>b<small class="sidenote"><sup>2</sup> two</small>c</p>';
  assert.equal(feedHtml(html, SITE, PAGE), '<p>abc</p>');
});

test('strips a multi-paragraph copy carrying block spans', () => {
  const html =
    '<p>x<small class="sidenote"><sup>1</sup> <span class="sidenote-p">a</span><span class="sidenote-p">b</span></small>y</p>';
  assert.equal(feedHtml(html, SITE, PAGE), '<p>xy</p>');
});

test('leaves small elements without the sidenote class alone', () => {
  const html = '<p><small>fine print</small></p>';
  assert.equal(feedHtml(html, SITE, PAGE), html);
});

test('removes baked soft hyphens', () => {
  assert.equal(feedHtml('<p>jus\u00ADti\u00ADfied</p>', SITE, PAGE), '<p>justified</p>');
});

test('absolutizes root-relative href and src against the origin', () => {
  const out = feedHtml('<a href="/writing/x/">x</a><img src="/images/a.png">', SITE, PAGE);
  assert.equal(out, '<a href="https://ritchot.me/writing/x/">x</a><img src="https://ritchot.me/images/a.png">');
});

test('leaves protocol-relative URLs untouched', () => {
  const html = '<a href="//example.com/x">x</a>';
  assert.equal(feedHtml(html, SITE, PAGE), html);
});

test('anchors fragment-only links to the page permalink', () => {
  const out = feedHtml('<a href="#user-content-fn-1">1</a>', SITE, PAGE);
  assert.equal(out, `<a href="${PAGE}#user-content-fn-1">1</a>`);
});

test('leaves absolute URLs untouched and tolerates a trailing-slash site', () => {
  const html = '<a href="https://example.com/">x</a>';
  assert.equal(feedHtml(html, 'https://ritchot.me/', PAGE), html);
});

test('escapeXml covers the four XML metacharacters, ampersand first', () => {
  assert.equal(escapeXml('a & b <c> "d"'), 'a &amp; b &lt;c&gt; &quot;d&quot;');
  assert.equal(escapeXml('&lt;'), '&amp;lt;');
});

test('strips the sidenote copies exactly as rehype-sidenotes writes them', () => {
  const el = (tagName, properties = {}, children = []) => ({ type: 'element', tagName, properties, children });
  const txt = (value) => ({ type: 'text', value });
  const tree = {
    type: 'root',
    children: [
      el('p', {}, [
        txt('Watching it'),
        el('sup', {}, [el('a', { dataFootnoteRef: true, href: '#user-content-fn-1' }, [txt('1')])]),
        txt(', it felt.'),
      ]),
      el('section', { dataFootnotes: true, className: ['footnotes'] }, [
        el('ol', {}, [
          el('li', { id: 'user-content-fn-1' }, [
            el('p', {}, [
              txt('The note. '),
              el('a', { dataFootnoteBackref: true, href: '#user-content-fnref-1' }, [txt('↩')]),
            ]),
          ]),
        ]),
      ]),
    ],
  };
  rehypeSidenotes()(tree);
  const page = toHtml(tree);
  assert.ok(page.includes('<small class="sidenote"'), 'the plugin wrote a copy');
  const out = feedHtml(page, SITE, PAGE);
  assert.ok(!out.includes('sidenote'));
  assert.equal(out.match(/The note\./g).length, 1);
});
