// Vercel serverless function: GET /api/flip?movie=barbie
// Needs env var GROQ_API_KEY (free at console.groq.com).
// Optional: TMDB_API_KEY (free; checks every movie is real + adds posters), GROQ_MODEL.

const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

// Simple per-IP limit (resets when the server restarts; stops casual abuse)
const hits = new Map();
const LIMIT = 10;              // flips
const WINDOW = 10 * 60 * 1000; // per 10 minutes
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < WINDOW);
  list.push(now);
  hits.set(ip, list);
  return list.length > LIMIT;
}

const prompt = m => `You are a film expert. The user typed this movie: "${m}".
1. Identify the real film (pick the most famous match). If no real film matches, return {"error":"short reason"}.
2. Write a 1-2 sentence plot summary in simple English.
3. List its 3 or 4 main messages or values (what the film argues or supports), each in under 8 words, and for each the exact opposite message.
4. Recommend 8 REAL, existing films (never invent titles; only films you are sure exist, with correct years) whose CENTRAL message clearly argues against one of those messages. Spread the picks across the different messages. Prefer well-known films. Do not pick the same film or its sequels.
5. Check each pick strictly. Do NOT pick films that only share a topic, genre or mood with the original, or that people often recommend together with it (for example, other mind-bending films for a mind-bending film). Ask: would a fan of the original say this film argues the opposite? If they would say it is similar, replace it.
This works in every direction: if the film is progressive, suggest films with traditional or conservative messages; if it is traditional, suggest progressive ones; same for any theme (hope/despair, war/peace, faith/doubt, etc.). Describe each film's message fairly and accurately, as its makers or fans would, without insulting anyone.
Use simple, easy English.
Reply with ONLY JSON, no other text:
{"title":"","year":"","summary":"","themes":[{"theme":"","opposite":""}],"picks":[{"title":"","year":"","flips":"the original message this opposes, copied from themes","why":"one sentence on how this film argues the opposite"}]}`;

// Look a film up on TMDB. Returns {found, year, poster} or null if no TMDB key.
async function tmdb(title, year) {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  const search = async withYear => {
    const u = new URL('https://api.themoviedb.org/3/search/movie');
    u.searchParams.set('api_key', key);
    u.searchParams.set('query', title);
    if (withYear && /^\d{4}$/.test(String(year))) u.searchParams.set('year', year);
    const r = await fetch(u);
    if (!r.ok) throw new Error('tmdb ' + r.status);
    return ((await r.json()).results || []);
  };
  try {
    let res = await search(true);
    if (!res.length) res = await search(false); // year may be off by one
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const hit = res.find(x => norm(x.title) === norm(title) || norm(x.original_title) === norm(title));
    if (!hit) return { found: false };
    return {
      found: true,
      year: (hit.release_date || '').slice(0, 4) || year,
      poster: hit.poster_path ? 'https://image.tmdb.org/t/p/w342' + hit.poster_path : null
    };
  } catch { return null; } // TMDB down: don't hide anything
}

module.exports = async (req, res) => {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many flips. Wait a few minutes.' });

  const movie = String((req.query && req.query.movie) || '').trim().slice(0, 80);
  if (!movie) return res.status(400).json({ error: 'Type a movie name.' });
  if (!process.env.GROQ_API_KEY) return res.status(500).json({ error: 'Server is missing its API key.' });

  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + process.env.GROQ_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4000,
        temperature: 0.4,
        messages: [{ role: 'user', content: prompt(movie) }]
      })
    });
    if (r.status === 429) return res.status(429).json({ error: 'The free daily limit is used up. Please try again later.' });
    if (!r.ok) {
      console.error('Groq error', r.status, await r.text());
      return res.status(502).json({ error: 'The movie reader is busy. Try again soon.' });
    }
    const j = await r.json();
    const text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (data.error || !Array.isArray(data.picks)) return res.status(200).json({ error: data.error || 'Could not find that movie.' });

    // Check every pick on TMDB: hide made-up films, fix years, add posters
    const checked = await Promise.all(data.picks.map(async p => {
      const t = await tmdb(p.title, p.year);
      if (!t) return p;              // no TMDB key: keep as is
      if (!t.found) return null;     // not a real film: drop it
      return { ...p, year: t.year, poster: t.poster };
    }));
    data.picks = checked.filter(Boolean).slice(0, 6);
    if (!data.picks.length) return res.status(200).json({ error: 'Could not find good opposite films. Try another movie.' });

    // Let Vercel's CDN reuse the answer for the same movie for a day (saves free quota)
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(data);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};
