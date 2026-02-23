require('dotenv').config();
const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 블로그 본문 추출
app.post('/api/extract', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL이 필요합니다.' });

  try {
    let targetUrl = url;
    let text = '';

    // 네이버 블로그 → 모바일 버전으로 변환
    if (url.includes('blog.naver.com')) {
      const match = url.match(/blog\.naver\.com\/([^/]+)\/(\d+)/);
      if (match) {
        targetUrl = `https://m.blog.naver.com/${match[1]}/${match[2]}`;
      } else {
        targetUrl = url.replace('blog.naver.com', 'm.blog.naver.com');
      }
    }

    const { data: html } = await axios.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      },
      timeout: 15000,
    });

    const $ = cheerio.load(html);

    // 불필요한 태그 제거
    $('script, style, nav, header, footer, .comment, #comment, .sidebar').remove();

    if (url.includes('blog.naver.com')) {
      // 네이버 블로그
      text = $('.se-main-container').text() || $('.post_ct').text() || $('.se_component_wrap').text();
    } else if (url.includes('tistory.com')) {
      // 티스토리
      text = $('.article_view').text() || $('.entry-content').text() || $('.tt_article_useless_p_margin').text();
    } else {
      // 일반 블로그
      text = $('article').text() || $('.post-content').text() || $('main').text() || $('body').text();
    }

    text = text.replace(/\s+/g, ' ').trim();

    if (!text) {
      return res.status(400).json({ error: '본문을 추출할 수 없습니다.' });
    }

    // 최대 8000자 제한
    if (text.length > 8000) {
      text = text.substring(0, 8000);
    }

    res.json({ text, length: text.length });
  } catch (err) {
    res.status(500).json({ error: `추출 실패: ${err.message}` });
  }
});

// AI 분석
app.post('/api/analyze', async (req, res) => {
  const { texts, apiKey, provider, customPrompt } = req.body;

  if (!texts || !texts.length) return res.status(400).json({ error: '분석할 텍스트가 없습니다.' });
  if (!apiKey) return res.status(400).json({ error: 'API 키가 필요합니다.' });
  if (!provider) return res.status(400).json({ error: 'AI provider를 선택해주세요.' });

  const systemPrompt = '당신은 마케팅 전문가입니다. 블로그 글들을 분석하여 상품/서비스의 소구점을 정리합니다.';

  const defaultPrompt = `아래 블로그 글들을 분석하여 다음 항목을 정리해주세요:

## 1. 핵심 특장점
- 상품/서비스의 주요 장점과 특징을 정리

## 2. 고객 소구점
- 고객이 관심을 가지는 포인트, 구매 동기

## 3. 차별화 포인트
- 경쟁 제품/서비스 대비 차별되는 요소

## 4. 자주 사용된 키워드
- 블로그 글에서 반복적으로 등장하는 키워드 목록

## 5. 활용 가능한 마케팅 문구
### 블로그용 (3개)
### SNS용 (3개)
### 영상용 (3개)

---

블로그 본문 내용:
`;

  const userPrompt = (customPrompt || defaultPrompt) + '\n\n' + texts.map((t, i) => `[블로그 ${i + 1}]\n${t}`).join('\n\n');

  try {
    let result = '';

    if (provider === 'claude') {
      const response = await axios.post(
        'https://api.anthropic.com/v1/messages',
        {
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        },
        {
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          timeout: 120000,
        }
      );
      result = response.data.content[0].text;
    } else if (provider === 'openai') {
      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o',
          max_tokens: 4096,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 120000,
        }
      );
      result = response.data.choices[0].message.content;
    } else {
      return res.status(400).json({ error: '지원하지 않는 provider입니다.' });
    }

    res.json({ result });
  } catch (err) {
    const msg = err.response?.data?.error?.message || err.message;
    res.status(500).json({ error: `AI 분석 실패: ${msg}` });
  }
});

app.listen(PORT, () => {
  console.log(`Blog Analyzer 서버 실행 중: http://localhost:${PORT}`);
});
