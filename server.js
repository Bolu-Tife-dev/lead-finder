const express = require('express');
const cors = require('cors');
const fetch = (...args) => import('node-fetch').then(({default: f}) => f(...args));

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const APIFY_TOKEN = process.env.APIFY_TOKEN;
const ACTOR_ID = 'compass~crawler-google-places';
const BASE = 'https://api.apify.com/v2';

app.post('/search', async (req, res) => {
  const { category, location, maxResults = 20, minRating = 0 } = req.body;

  if (!category || !location) {
    return res.status(400).json({ error: 'category and location are required' });
  }

  console.log(`[Search] "${category}" in "${location}" — max ${maxResults}, min rating ${minRating}`);

  try {
    // Start actor run
    const runRes = await fetch(`${BASE}/acts/${ACTOR_ID}/runs?token=${APIFY_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        searchStringsArray: [`${category} in ${location}`],
        maxCrawledPlacesPerSearch: parseInt(maxResults),
        language: 'en',
        includeHistogram: false,
        includeOpeningHours: false,
        includePeopleAlsoSearch: false
      })
    });

    if (!runRes.ok) {
      const err = await runRes.text();
      throw new Error(`Apify start error ${runRes.status}: ${err.slice(0, 200)}`);
    }

    const runData = await runRes.json();
    const runId = runData.data.id;
    const datasetId = runData.data.defaultDatasetId;
    console.log(`[Run started] ID: ${runId}`);

    // Poll until done
    let status = 'RUNNING';
    let attempts = 0;
    while (status === 'RUNNING' || status === 'READY' || status === 'INITIALIZING') {
      await new Promise(r => setTimeout(r, 5000));
      attempts++;
      const statusRes = await fetch(`${BASE}/actor-runs/${runId}?token=${APIFY_TOKEN}`);
      const statusData = await statusRes.json();
      status = statusData.data.status;
      console.log(`[Poll ${attempts}] Status: ${status}`);
      if (attempts > 36) throw new Error('Timed out after 3 minutes');
      if (status === 'FAILED' || status === 'ABORTED') throw new Error(`Run ${status}`);
    }

    // Fetch results
    const itemsRes = await fetch(`${BASE}/datasets/${datasetId}/items?token=${APIFY_TOKEN}&format=json&clean=true`);
    if (!itemsRes.ok) throw new Error(`Failed to fetch results: ${itemsRes.status}`);
    let items = await itemsRes.json();

    // Filter by rating
    if (minRating > 0) {
      items = items.filter(p => p.totalScore && p.totalScore >= parseFloat(minRating));
    }

    // Normalize fields
    const leads = items.map((p, i) => ({
      id: i,
      name: p.title || 'Unknown',
      category: p.categoryName || category,
      stars: p.totalScore || null,
      reviews: p.reviewsCount || 0,
      phone: p.phone || null,
      address: p.address || null,
      website: p.website || null,
      mapsUrl: p.url || `https://maps.google.com/?q=${encodeURIComponent((p.title || '') + ' ' + location)}`
    }));

    console.log(`[Done] ${leads.length} leads found`);
    res.json({ leads });

  } catch (err) {
    console.error('[Error]', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(3000, () => console.log('Lead Finder running at http://localhost:3000'));
