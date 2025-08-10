import express from 'express';
import fetch from 'node-fetch';
import dotenv from 'dotenv';
import * as cheerio from 'cheerio'; // ⬅️ 추가

dotenv.config();
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

const NAVER_API = 'https://openapi.naver.com/v1/search/news.json';
const HEADERS = {
  'X-Naver-Client-Id': process.env.NAVER_CLIENT_ID || '',
  'X-Naver-Client-Secret': process.env.NAVER_CLIENT_SECRET || ''
};

// 도메인 → 매체명 간단 매핑 (부족하면 점진적으로 추가)
const DOMAIN_MAP = {
  'mk.co.kr': '매일경제',
  'insightkorea.co.kr': '인사이트코리아',
  'chosun.com': '조선일보',
  'joongang.co.kr': '중앙일보',
  'hani.co.kr': '한겨레',
  'donga.com': '동아일보',
  'yna.co.kr': '연합뉴스',
  'edaily.co.kr': '이데일리',
  'sedaily.com': '서울경제',
  'hankyung.com': '한국경제',
  'newsis.com': '뉴시스',
  'news1.kr': '뉴스1',
  'biz.chosun.com': '조선비즈',
  'jtbc.co.kr': 'JTBC',
  'kbs.co.kr': 'KBS',
  'sbs.co.kr': 'SBS',
  'mbc.co.kr': 'MBC',
};

// 간단 캐시 (메모리) — 30분 TTL
const nameCache = new Map(); // key: url, value: {name, ts}
const CACHE_TTL_MS = 30 * 60 * 1000;

function domainFromUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

// 타임아웃이 있는 fetch 도우미
async function fetchWithTimeout(url, { timeout = 4000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    return res;
  } finally {
    clearTimeout(id);
  }
}

// 언론사 이름 얻기: 1) og:site_name → 2) 도메인 매핑 → 3) 도메인
async function getPublisherName(articleUrl) {
  const now = Date.now();
  const cached = nameCache.get(articleUrl);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return cached.name;
  }

  const host = domainFromUrl(articleUrl);
  // 네이버 뉴스 중계 링크인 경우 원문 링크가 it.originallink에 없을 수도 있으니 그대로 시도

  try {
    const r = await fetchWithTimeout(articleUrl, { timeout: 3500 });
    if (r.ok) {
      const html = await r.text();
      const $ = cheerio.load(html);

      // 1) 표준 OGP
      let siteName =
        $('meta[property="og:site_name"]').attr('content') ||
        $('meta[name="og:site_name"]').attr('content') ||
        '';

      // 일부 매체는 twitter:site_name 등 변형을 쓸 수 있어 보조적으로 탐색
      if (!siteName) {
        siteName =
          $('meta[property="twitter:site"]').attr('content') ||
          $('meta[name="twitter:site"]').attr('content') ||
          '';
      }

      // 특수 케이스: 타이틀 접미부에서 매체명 추정 (예: "... - 매체명")
      if (!siteName) {
        const title = $('title').text() || '';
        const parts = title.split(' - ');
        if (parts.length > 1) {
          siteName = parts[parts.length - 1].trim();
        }
      }

      const finalName =
        (siteName && siteName.replace(/\s+/g, ' ').trim()) ||
        DOMAIN_MAP[host] ||
        host ||
        'news.naver.com';

      nameCache.set(articleUrl, { name: finalName, ts: now });
      return finalName;
    }
  } catch (_) {
    // 타임아웃/네트워크 에러 시 캐치 후 fallback
  }

  const fallback = DOMAIN_MAP[host] || host || 'news.naver.com';
  nameCache.set(articleUrl, { name: fallback, ts: now });
  return fallback;
}

app.get('/api/news', async (req, res) => {
  try {
    const query = (req.query.query || '').toString();
    const display = Math.min(parseInt((req.query.display || '10').toString(), 10), 20);

    if (!HEADERS['X-Naver-Client-Id'] || !HEADERS['X-Naver-Client-Secret']) {
      return res.status(500).json({
        error: 'NAVER_CLIENT_ID/SECRET 미설정',
        hint: '.env 파일에 키를 설정하세요.'
      });
    }

    const url = new URL(NAVER_API);
    url.searchParams.set('query', query);
    url.searchParams.set('display', String(display));
    url.searchParams.set('sort', 'date'); // 최신순

    const r = await fetch(url.toString(), { headers: HEADERS });
    if (!r.ok) {
      const text = await r.text();
      return res.status(r.status).json({ error: 'Naver API error', detail: text });
    }

    const data = await r.json();

    // 각 아이템에 대해 언론사 이름 보강
    const raw = data.items || [];
    const items = await Promise.all(
      raw.map(async (it) => {
        const title = (it.title || '').replace(/<[^>]+>/g, ''); // 태그 제거
        const link = it.originallink || it.link || '';
        let source = domainFromUrl(link) || 'news.naver.com';

        // 언론사 이름 가져오기 시도
        if (link) {
          source = await getPublisherName(link);
        } else if (DOMAIN_MAP[source]) {
          source = DOMAIN_MAP[source];
        }

        return { title, link, source };
      })
    );

    res.json({ query, count: items.length, items });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
