import fs from 'node:fs';
import { chromium } from 'playwright';

const HKFA_FIXTURES_URL = 'https://hkfa.com/competitions/fixtures';
const OUTPUT_FILE = 'hkpl-latest.json';

function loadExistingData() {
  try {
    if (fs.existsSync(OUTPUT_FILE)) {
      return JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf-8'));
    }
  } catch (err) {
    console.warn('讀取現有 hkpl-latest.json 失敗，將建立新檔案:', err.message);
  }
  return {
    updatedAt: new Date().toISOString(),
    matches: [],
    standings: [],
    topScorers: [],
    hk1dMatches: [],
    hk1dStandings: [],
    hk1dTopScorers: []
  };
}

function normalizeTeamName(name = '') {
  const clean = name.trim();
  if (clean.includes('傑志')) return '傑志';
  if (clean.includes('理文')) return '理文';
  if (clean.includes('北區')) return '高力北區';
  if (clean.includes('大埔')) return '大埔';
  if (clean.includes('東區')) return '東區';
  if (clean.includes('東方')) return '東方';
  if (clean.includes('南區')) return '冠忠南區';
  if (clean.includes('流浪')) return '標準流浪';
  if (clean.includes('港會')) return '港會';
  if (clean.includes('沙田')) return '至尊沙田';
  if (clean.includes('九龍城')) return '和富九龍城';
  return clean;
}

function detectCompetition(text = '') {
  if (text.includes('高級組銀牌') || text.includes('銀牌')) return '高級組銀牌';
  if (text.includes('足總盃')) return '足總盃';
  if (text.includes('菁英盃')) return '菁英盃';
  if (text.includes('甲組')) return '香港甲組';
  return '港超聯';
}

async function main() {
  const existingData = loadExistingData();
  let browser;

  try {
    console.log(`正在啟動無頭瀏覽器前往 ${HKFA_FIXTURES_URL} ...`);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      locale: 'zh-HK'
    });
    const page = await context.newPage();

    await page.goto(HKFA_FIXTURES_URL, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(4000);

    // 嘗試展開或等待動態渲染的賽程列表
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(1500);

    const scrapedPayload = await page.evaluate(() => {
      const items = [];
      const rowSelectors = [
        'table tbody tr',
        '.fixture-item',
        '.match-item',
        '.fixtures-list .item',
        '[class*="fixture"]',
        '[class*="match-row"]',
        '[class*="MatchCard"]'
      ];

      let nodes = [];
      for (const sel of rowSelectors) {
        const found = document.querySelectorAll(sel);
        if (found && found.length >= 3) {
          nodes = Array.from(found);
          break;
        }
      }

      nodes.forEach((el) => {
        const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (text && text.length > 10 && text.length < 400) {
          items.push(text);
        }
      });

      // 若表格/卡片結構不足，退回擷取包含日期與對賽字眼的文字行
      if (items.length < 3) {
        const bodyLines = (document.body.innerText || '')
          .split('\n')
          .map((l) => l.replace(/\s+/g, ' ').trim())
          .filter((l) => l.length > 10 && l.length < 260);
        bodyLines.forEach((line) => {
          if (/\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(line) && /(vs|VS|v\.s\.|\d+\s*[-:]\s*\d+)/.test(line)) {
            items.push(line);
          }
        });
      }

      return {
        title: document.title,
        rows: Array.from(new Set(items))
      };
    });

    console.log(`頁面標題: ${scrapedPayload.title}，擷取到 ${scrapedPayload.rows.length} 條潛在賽事紀錄`);

    const parsedHkpl = [];
    const parsedHk1d = [];
    const nowIso = new Date().toISOString();

    scrapedPayload.rows.forEach((rowText, idx) => {
      const dateMatch = rowText.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
      const timeMatch = rowText.match(/(\d{1,2}:\d{2})/);
      const scoreMatch = rowText.match(/(\d+)\s*[-:]\s*(\d+)/);

      if (!dateMatch) return;

      const yyyy = dateMatch[1];
      const mm = dateMatch[2].padStart(2, '0');
      const dd = dateMatch[3].padStart(2, '0');
      const hm = timeMatch ? timeMatch[1].padStart(5, '0') : '15:00';
      const kickoffISO = `${yyyy}-${mm}-${dd}T${hm}:00+08:00`;

      const comp = detectCompetition(rowText);
      const kickoffMs = new Date(kickoffISO).getTime();
      const isPast = Number.isFinite(kickoffMs) && kickoffMs < Date.now() - 2 * 60 * 60 * 1000;
      const isFinished = (Boolean(scoreMatch) && !rowText.includes('未開賽')) || isPast;
      const homeScore = isFinished && scoreMatch ? parseInt(scoreMatch[1], 10) : null;
      const awayScore = isFinished && scoreMatch ? parseInt(scoreMatch[2], 10) : null;

      const parts = rowText.split(/\s+(?:vs|VS|v\.s\.|\d+\s*[-:]\s*\d+)\s+/);
      if (parts.length < 2) return;

      const home = normalizeTeamName(parts[0].split(' ').slice(-1)[0]);
      const away = normalizeTeamName(parts[1].split(' ')[0]);
      if (!home || !away || home === away) return;

      const matchObj = {
        id: `hkfa-${yyyy}${mm}${dd}-${idx}`,
        competition: comp,
        round: 'HKFA 官網同步',
        home,
        away,
        kickoffISO,
        venue: '以足總官網為準',
        status: isFinished ? 'finished' : 'upcoming',
        homeScore,
        awayScore
      };

      if (comp === '香港甲組') {
        parsedHk1d.push(matchObj);
      } else {
        parsedHkpl.push(matchObj);
      }
    });

    // 若成功抓到較多新賽事則覆蓋；否則保留現有資料並更新時間戳，避免誤清空
    const nextMatches = parsedHkpl.length >= 5 ? parsedHkpl : existingData.matches;
    const nextHk1dMatches =
      parsedHk1d.length >= 3
        ? parsedHk1d
        : existingData.hk1dMatches && existingData.hk1dMatches.length
          ? existingData.hk1dMatches
          : [];

    const nextData = {
      ...existingData,
      updatedAt: nowIso,
      source: 'HKFA Official Website (hkfa.com/competitions/fixtures)',
      matches: parsedHkpl.length >= 3 ? parsedHkpl : existingData.matches,
      hk1dMatches: parsedHk1d.length >= 3 ? parsedHk1d : existingData.hk1dMatches
    };

    // 確保已過開賽時間的賽事不會停留在 upcoming，並合併既有未開賽賽程作後備
    const mergedMap = new Map();
    (existingData.matches || []).forEach((m) => mergedMap.set(m.id, m));
    (nextData.matches || []).forEach((m) => mergedMap.set(m.id, m));
    nextData.matches = Array.from(mergedMap.values()).map((m) => {
      const t = new Date(m.kickoffISO).getTime();
      if (m.status === 'upcoming' && Number.isFinite(t) && t < Date.now() - 2 * 60 * 60 * 1000) {
        return { ...m, status: 'finished', homeScore: m.homeScore ?? 0, awayScore: m.awayScore ?? 0 };
      }
      return m;
    });

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(nextData, null, 2), 'utf-8');
    console.log(
      `更新完成！港超/盃賽: ${parsedHkpl.length} 場解析成功，甲組: ${parsedHk1d.length} 場解析成功。`
    );
  } catch (err) {
    console.error('抓取 HKFA 官網時發生錯誤，已保留原有 hkpl-latest.json:', err.message);
    existingData.lastCheckAt = new Date().toISOString();
    existingData.lastError = err.message;
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(existingData, null, 2), 'utf-8');
  } finally {
    if (browser) await browser.close();
  }
}

main();
