import express from 'express';
import fetch from 'node-fetch';
import dotenv from 'dotenv';

dotenv.config();
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static('public'));

const NAVER_API = 'https://openapi.naver.com/v1/search/news.json';
const HEADERS = {
  'X-Naver-Client-Id': process.env.NAVER_CLIENT_ID || '',
  'X-Naver-Client-Secret': process.env.NAVER_CLIENT_SECRET || ''
};

function domainFromUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

// /api/news?query=구광모&display=10
app.get('/api/news', async (req, res) => {
  try {
    const query = req.query.query?.toString() || '';
    const display = Math.min(parseInt(req.query.display?.toString() || '10', 10), 20);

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

    const items = (data.items || []).map((it) => {
      const title = (it.title || '').replace(/<[^>]+>/g, ''); // 태그 제거
      const link = it.originallink || it.link || '';
      const source = domainFromUrl(link) || 'news.naver.com';
      return { title, link, source };
    });

    res.json({ query, count: items.length, items });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});