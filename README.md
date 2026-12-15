# Flip Side – opposite movie finder

Type a movie, get films with the opposite message. Runs free on Vercel + Groq + TMDB.

## Files
- `index.html` – the website
- `api/flip.js` – server function that asks the AI (keeps your keys secret)

## Put it online (all free)

1. **Groq key (the AI)**
   Sign up at console.groq.com (no credit card) → API Keys → Create key.

2. **TMDB key (checks movies are real + posters)** – strongly recommended
   Free account at themoviedb.org → Settings → API → request an API key (v3).
   Without it, the AI may sometimes suggest movies that don't exist.

3. **Push to GitHub**
   New repo, upload these files (keep the `api` folder).

4. **Import into Vercel**
   vercel.com → Add New → Project → pick the repo → Deploy. No build settings needed.

5. **Add the keys**
   Vercel project → Settings → Environment Variables:
   - `GROQ_API_KEY` = your Groq key
   - `TMDB_API_KEY` = your TMDB key
   Then Deployments → ⋯ → Redeploy.

## Free limits
- Groq's free plan allows only about 100 searches per day for the whole site
  (check your exact numbers at console.groq.com → Settings → Limits).
  When it runs out, the site shows "free daily limit is used up". You are never charged.
- Same movie searched again = served from Vercel's cache for a day, so it doesn't use the limit.
- Each visitor: 10 flips per 10 minutes (change `LIMIT` in `api/flip.js`).

## Change the AI model
Default is `openai/gpt-oss-120b`. To use another Groq model, add env var `GROQ_MODEL`
with a model ID from your Groq console.

Never put your keys inside `index.html` — anyone could copy them.
