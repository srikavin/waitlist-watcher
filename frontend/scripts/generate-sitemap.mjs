import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const origin = 'https://waitlist-watcher.web.app';
const escapeXml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

export function generateSitemap(config) {
    const urls = new Set();
    for (const semester of config.semesters.semesters) {
        if (!/^\d{6}$/.test(semester.id)) throw new Error(`Invalid semester ID: ${semester.id}`);
        const paths = ['/', '/departments'];
        for (const prefix of semester.prefixes ?? []) {
            if (!/^[A-Z]{3,8}$/.test(prefix)) throw new Error(`Invalid department prefix: ${prefix}`);
            paths.push(`/department/${prefix}`);
        }
        for (const path of paths) urls.add(`${origin}${path}?semester=${semester.id}`);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...urls].map(url => `  <url><loc>${escapeXml(url)}</loc></url>`).join('\n')}\n</urlset>\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const config = JSON.parse(await readFile(new URL('../../common/config.json', import.meta.url), 'utf8'));
    const xml = generateSitemap(config);
    await writeFile(new URL('../public/sitemap.xml', import.meta.url), xml);
    console.log(`Generated sitemap for ${config.semesters.semesters.length} semesters`);
}
