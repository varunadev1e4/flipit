// Vercel serverless function: GET /api/flip?type=movie|book&dir=opposite|similar&q=barbie
// Needs env var GROQ_API_KEY (free at console.groq.com).
// Optional: TMDB_API_KEY (checks films are real + posters), GROQ_MODEL.
// Books are checked on Open Library (free, no key needed).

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

const ask=(m,type,d)=>{const book=type==='book',sim=d==='similar';const w=book?'book':'film',W=book?'books':'films';return `You are a ${w} expert. The user typed this ${w}: "${m}".
1. Identify the real ${w} (pick the most famous match). If no real ${w} matches, return {"error":"short reason"}.
2. Write a 1-2 sentence ${book?'story':'plot'} summary in simple English.
3. List its 3 or 4 main messages or values (what the ${w} argues or supports), each in under 8 words${sim?'':', and for each the exact opposite message'}.
4. Recommend 8 REAL, existing ${W} (never invent titles; only ${W} you are sure exist, with correct ${book?'authors and ':''}years) whose CENTRAL message ${sim?'clearly shares one of those messages':'clearly argues against one of those messages'}. Spread the picks across the different messages. Prefer well-known ${W}. Do not pick the same ${w}, its sequels${book?', or other books in the same series':''}.
5. Check each pick strictly. ${sim?`Do NOT pick ${W} that only share a genre, setting or mood but carry a different message. Ask: would a fan of the original say this ${w} says the same thing in a new way? If not, replace it.`:`Do NOT pick ${W} that only share a topic, genre or mood with the original, or that people often recommend together with it. Ask: would a fan of the original say this ${w} argues the opposite? If they would say it is similar, replace it.`}
${sim?'':`This works in every direction: if the ${w} is progressive, suggest ${W} with traditional or conservative messages; if it is traditional, suggest progressive ones; same for any theme (hope/despair, war/peace, faith/doubt, etc.). `}Describe each ${w}'s message fairly and accurately, as its makers or fans would, without insulting anyone.
Use simple, easy English.
Reply with ONLY JSON, no other text:
{"title":"",${book?'"author":"",':''}"year":"","summary":"","themes":[{"theme":""${sim?'':',"opposite":""'}}],"picks":[{"title":"",${book?'"author":"",':''}"year":"","flips":"the original message this ${sim?'shares':'opposes'}, copied from themes","why":"one sentence on how this ${w} ${sim?'carries the same message':'argues the opposite'}"}]}`};

const norm = s => String(s || '').toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[^a-z0-9]/g, '');

// Film check on TMDB. Returns {found, year, poster}, or null if it can't check.
async function checkFilm(p) {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  const search = async withYear => {
    const u = new URL('https://api.themoviedb.org/3/search/movie');
    u.searchParams.set('api_key', key);
    u.searchParams.set('query', p.title);
    if (withYear && /^\d{4}$/.test(String(p.year))) u.searchParams.set('year', p.year);
    const r = await fetch(u);
    if (!r.ok) throw new Error('tmdb ' + r.status);
    return (await r.json()).results || [];
  };
  try {
    let res = await search(true);
    if (!res.length) res = await search(false); // year may be off by one
    const hit = res.find(x => norm(x.title) === norm(p.title) || norm(x.original_title) === norm(p.title));
    if (!hit) return { found: false };
    return {
      found: true,
      year: (hit.release_date || '').slice(0, 4) || p.year,
      poster: hit.poster_path ? 'https://image.tmdb.org/t/p/w342' + hit.poster_path : null
    };
  } catch { return null; }
}

// Book check on Open Library (free, no key). Returns {found, year, author, poster}, or null if it can't check.
async function checkBook(p) {
  try {
    const u = new URL('https://openlibrary.org/search.json');
    u.searchParams.set('title', p.title);
    if (p.author) u.searchParams.set('author', p.author);
    u.searchParams.set('limit', '5');
    u.searchParams.set('fields', 'title,author_name,first_publish_year,cover_i');
    const r = await fetch(u, { headers: { 'User-Agent': 'FlipSide/1.0 (opposite book finder)' } });
    if (!r.ok) return null;
    const docs = (await r.json()).docs || [];
    const t = norm(p.title);
    const hit = docs.find(d => { const n = norm(d.title); return n === t || n.startsWith(t) || t.startsWith(n); });
    if (!hit) return { found: false };
    return {
      found: true,
      year: hit.first_publish_year ? String(hit.first_publish_year) : p.year,
      author: (hit.author_name && hit.author_name[0]) || p.author,
      poster: hit.cover_i ? 'https://covers.openlibrary.org/b/id/' + hit.cover_i + '-M.jpg' : null
    };
  } catch { return null; }
}

module.exports = async (req, res) => {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many flips. Wait a few minutes.' });

  const q = req.query || {};
  const type = q.type === 'book' ? 'book' : 'movie';
  const dir = q.dir === 'similar' ? 'similar' : 'opposite';
  const name = String(q.q || q.movie || '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ error: 'Type a name.' });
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
        messages: [{ role: 'user', content: ask(name, type, dir) }]
      })
    });
    if (r.status === 429) return res.status(429).json({ error: 'The free daily limit is used up. Please try again later.' });
    if (!r.ok) {
      console.error('Groq error', r.status, await r.text());
      return res.status(502).json({ error: 'The reader is busy. Try again soon.' });
    }
    const j = await r.json();
    const text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (data.error || !Array.isArray(data.picks)) {
      return res.status(200).json({ error: data.error || `Could not find that ${type === 'book' ? 'book' : 'movie'}.` });
    }

    // Check every pick: hide made-up titles, fix years/authors, add posters or covers
    const check = type === 'book' ? checkBook : checkFilm;
    const checked = await Promise.all(data.picks.map(async p => {
      const c = await check(p);
      if (!c) return p;            // can't check: keep as is
      if (!c.found) return null;   // not real: drop it
      return { ...p, year: c.year, ...(c.author ? { author: c.author } : {}), poster: c.poster };
    }));
    data.picks = checked.filter(Boolean).slice(0, 6);
    if (!data.picks.length) return res.status(200).json({ error: 'Could not find good picks. Try another one.' });

    // Let Vercel's CDN reuse the answer for the same search for a day (saves free quota)
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(data);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};