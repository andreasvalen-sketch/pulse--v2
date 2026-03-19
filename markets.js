export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { type, ticker } = req.query;

  try {
    if (type === 'batch') {
      const tickers = (ticker || '').split(',').filter(Boolean);
      const results = await Promise.allSettled(tickers.map(fetchYahoo));
      const data = {};
      results.forEach((r, i) => {
        data[tickers[i]] = r.status === 'fulfilled' ? r.value : { ticker: tickers[i], error: r.reason?.message };
      });
      return res.json(data);
    }

    if (type === 'newspaper') {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey) return res.status(500).json({ error: 'ANTHROPIC_API_KEY mangler i Vercel Environment Variables' });

      const coreTickers = ['EQNR.OL','DNB.OL','AKRBP.OL','TEL.OL','AAPL','NVDA','TSLA','MSFT','META','BTC-USD','ETH-USD','SOL-USD'];
      const results = await Promise.allSettled(coreTickers.map(fetchYahoo));
      const mkt = {};
      results.forEach((r, i) => {
        if (r.status === 'fulfilled' && !r.value.error) mkt[coreTickers[i]] = r.value;
      });

      const lines = Object.entries(mkt).map(([t, d]) =>
        `${d.name} (${t}): ${d.priceRaw?.toFixed(2)} ${d.currencyCode} | Endring: ${d.changePercent?.toFixed(2)}% | Forrige: ${d.prevRaw?.toFixed(2)}`
      ).join('\n');

      const now = new Date();
      const dato = now.toLocaleDateString('nb-NO', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
      const kl = now.toLocaleTimeString('nb-NO', { hour:'2-digit', minute:'2-digit' });

      const prompt = `Du er Pulse, Norges beste AI-finansredaktør. Dato: ${dato}, kl. ${kl}.\n\nHer er EKTE live markedsdata akkurat nå:\n${lines}\n\nSkriv en komplett norsk finansavis basert på disse ekte tallene. Bruk de faktiske prosenttallene og kursene.\n\nSvar KUN med gyldig JSON (ingen markdown, ingen forklaringer utenfor JSON):\n{\n  "breaking": "En dramatisk breaking-setning med ekte tall fra dataene over",\n  "leadKicker": "3 ord — tema for dagen",\n  "leadHeadline": "Dramatisk avisoverskrift som fanger det viktigste som skjer akkurat nå. Bruk ekte selskapsnavn og tall.",\n  "leadIntro": "To avsnitt (skill med \\n\\n) som forklarer hva som skjer OG HVORFOR. Bruk ekte kurs og prosenter fra dataene. Skriv for en norsk 18-åring.",\n  "leadContext": "To avsnitt med dypere konsekvenser — hva betyr dette for norske investorer konkret?",\n  "articles": [\n    {"kicker": "kategori", "headline": "overskrift", "body": "2-3 setninger med ekte tall"},\n    {"kicker": "kategori", "headline": "overskrift", "body": "2-3 setninger"},\n    {"kicker": "kategori", "headline": "overskrift", "body": "2-3 setninger"}\n  ],\n  "explainCards": [\n    {"q": "Spørsmål folk stiller seg nå", "headline": "Forklaringsoverskrift", "preview": "En setning", "full": "Tre avsnitt med fullstendig forklaring på norsk. Enkelt språk. Bruk ekte tall.\\n\\nAndre avsnitt med mer detalj.\\n\\nTredje avsnitt med konklusjon. Dette er ikke finansiell rådgivning.", "color": "teal"},\n    {"q": "Annet viktig spørsmål", "headline": "Overskrift 2", "preview": "En setning", "full": "Tre avsnitt forklaring.\\n\\nAndre avsnitt.\\n\\nTredje avsnitt. Dette er ikke finansiell rådgivning.", "color": "red"},\n    {"q": "Spørsmål 3", "headline": "Overskrift 3", "preview": "En setning", "full": "Tre avsnitt.\\n\\nAndre.\\n\\nTredje. Dette er ikke finansiell rådgivning.", "color": "amber"},\n    {"q": "Spørsmål 4", "headline": "Overskrift 4", "preview": "En setning", "full": "Tre avsnitt.\\n\\nAndre.\\n\\nTredje. Dette er ikke finansiell rådgivning.", "color": "purple"}\n  ],\n  "miniStories": [\n    {"tag": "kategori", "headline": "overskrift", "body": "2 setninger"},\n    {"tag": "kategori", "headline": "overskrift", "body": "2 setninger"},\n    {"tag": "kategori", "headline": "overskrift", "body": "2 setninger"}\n  ],\n  "learnings": [\n    {"num": "01", "q": "Konsept å forstå basert på dagens marked", "a": "Forklaring i 3-4 setninger. Enkelt norsk."},\n    {"num": "02", "q": "Konsept 2", "a": "Forklaring"},\n    {"num": "03", "q": "Konsept 3", "a": "Forklaring"}\n  ]\n}`;

      const aiRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4000,
          messages: [{ role: 'user', content: prompt }]
        })
      });

      const aiData = await aiRes.json();
      if (aiData.error) return res.status(500).json({ error: aiData.error.message, marketData: mkt });

      const raw = aiData.content?.[0]?.text || '{}';
      try {
        const clean = raw.replace(/^```json\s*/,'').replace(/\s*```$/,'').trim();
        const newspaper = JSON.parse(clean);
        return res.json({ newspaper, marketData: mkt });
      } catch(e) {
        return res.status(500).json({ error: 'JSON parse feil', raw: raw.slice(0,500), marketData: mkt });
      }
    }

    return res.status(400).json({ error: 'Ukjent type: ' + type });

  } catch(err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
}

async function fetchYahoo(ticker) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`;
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' }
  });
  if (!r.ok) throw new Error(`Yahoo HTTP ${r.status} for ${ticker}`);
  const d = await r.json();
  const meta = d.chart?.result?.[0]?.meta;
  if (!meta) throw new Error(`Ingen meta for ${ticker}`);

  const price = meta.regularMarketPrice ?? meta.chartPreviousClose;
  const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
  const change = price - prev;
  const changePct = prev > 0 ? (change / prev) * 100 : 0;
  const ex = meta.exchangeName || meta.fullExchangeName || '';
  const cur = getCurrency(ex, ticker);

  return {
    ticker, name: meta.shortName || meta.symbol || ticker,
    price: fmtPrice(price, cur), priceRaw: price, prevRaw: prev,
    change: change.toFixed(2), changePercent: changePct,
    currencyCode: cur.code, exchange: ex,
    high52: meta.fiftyTwoWeekHigh, low52: meta.fiftyTwoWeekLow,
    marketCap: meta.marketCap,
  };
}

function getCurrency(ex, ticker) {
  if (ticker.endsWith('.OL') || ['OSL','OB'].some(e => ex.includes(e))) return {code:'NOK',sym:'kr',after:true};
  if (ticker.endsWith('.ST') || ex.includes('STO')) return {code:'SEK',sym:'kr',after:true};
  if (ticker.endsWith('.CO') || ex.includes('CPH')) return {code:'DKK',sym:'kr',after:true};
  if (['LSE','IOB'].some(e => ex.includes(e))) return {code:'GBP',sym:'£',after:false};
  if (['GER','ETR','FRA','PAR','AMS'].some(e => ex.includes(e))) return {code:'EUR',sym:'€',after:false};
  return {code:'USD',sym:'$',after:false};
}

function fmtPrice(p, cur) {
  if (p == null || isNaN(p)) return '—';
  const dec = p >= 1000 ? 0 : p >= 10 ? 2 : 3;
  if (cur.after) return p.toLocaleString('nb-NO',{minimumFractionDigits:2,maximumFractionDigits:dec}) + ' ' + cur.sym;
  if (p >= 1000) return cur.sym + p.toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:0});
  return cur.sym + p.toFixed(dec);
}
