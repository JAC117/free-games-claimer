import { mkdirSync } from 'node:fs';
import chalk from 'chalk';
import { dataDir, jsonDb, datetime, notify, html_game_list } from './src/util.js';
import { cfg } from './src/config.js';

const API_URL = `https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=${encodeURIComponent(cfg.eg_country)}&allowCountries=${encodeURIComponent(cfg.eg_country)}`;
const FALLBACK_URL = 'https://store.epicgames.com/en-US/free-games';

const getActiveFreeOffer = (el, now) => {
  const offerGroups = el.promotions?.promotionalOffers || [];
  for (const group of offerGroups) {
    for (const offer of group.promotionalOffers || []) {
      const start = Date.parse(offer.startDate);
      const end = Date.parse(offer.endDate);
      if (offer.discountSetting?.discountPercentage === 0 && start <= now && now < end) {
        return offer;
      }
    }
  }
  return null;
};

const getGameUrl = el => {
  const rawSlug = el.catalogNs?.mappings?.[0]?.pageSlug
    || el.offerMappings?.[0]?.pageSlug
    || el.productSlug
    || el.urlSlug;
  if (!rawSlug) return FALLBACK_URL;
  const slug = rawSlug.replace(/\/home$/, '');
  const isBundle = el.offerType === 'BUNDLE' || el.categories?.some(c => c.path === 'bundles');
  return `https://store.epicgames.com/en-US/${isBundle ? 'bundles' : 'p'}/${slug}`;
};

console.log(datetime(), `started checking epic-games freebies (notify-only, country=${cfg.eg_country})`);

const db = await jsonDb('epic-games-notify.json', {});

try {
  const res = await fetch(API_URL);
  if (!res.ok) throw new Error(`Epic Games API returned HTTP ${res.status}`);
  const payload = await res.json();
  const elements = payload?.data?.Catalog?.searchStore?.elements || [];
  const now = Date.now();

  const freeGames = [];
  for (const el of elements) {
    const offer = getActiveFreeOffer(el, now);
    if (!offer) continue;
    if (el.price?.totalPrice?.discountPrice !== undefined && el.price.totalPrice.discountPrice !== 0) continue;

    const title = el.title || 'Unknown Title';
    const url = getGameUrl(el);
    const endDate = offer.endDate;
    const key = `${el.id}:${endDate}`;
    const until = endDate.slice(0, 10);
    freeGames.push({ key, title, url, endDate, status: `free until ${until}` });
  }

  if (!freeGames.length) {
    console.log('Currently no free games found.');
  } else {
    const newGames = [];
    for (const game of freeGames) {
      const alreadyNotified = Boolean(db.data[game.key]);
      console.log(`Free now: ${chalk.blue(game.title)} (${game.status}) - ${game.url}${alreadyNotified ? ' [already notified]' : ''}`);
      if (!alreadyNotified) newGames.push(game);
    }

    if (newGames.length) {
      if (cfg.dryrun) {
        console.log('DRYRUN=1 -> Skip notification and DB update.');
      } else {
        await notify(`Epic Games Free Now:<br>${html_game_list(newGames)}`);
        for (const game of newGames) {
          db.data[game.key] = { title: game.title, url: game.url, endDate: game.endDate, notifiedAt: datetime() };
        }
        mkdirSync(dataDir(''), { recursive: true });
        await db.write();
        console.log(`Notified ${newGames.length} new free game(s).`);
      }
    } else {
      console.log('All currently free games have already been notified.');
    }
  }
} catch (error) {
  process.exitCode ||= 1;
  console.error('--- Exception:');
  console.error(error);
  if (error.message && process.exitCode != 130) {
    await notify(`epic-games-notify failed: ${error.message.split('\n')[0]}`).catch(_ => { });
  }
}
