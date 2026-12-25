const {test} = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");

test("Testudo can display waitlist and holdfile counts independently", async t => {
    const waitlist = '<span class="seats-info-label"> Waitlist:</span><span class="waitlist-count">2</span>';
    const holdfile = '<span class="seats-info-label">Holdfile:</span> <span class="waitlist-count"> 3 </span>';
    const section = (id, counts) => `
        <div class="section">
            <span class="section-id">${id}</span>
            <span class="open-seats-count">0</span>
            <span class="total-seats-count">30</span>
            <span class="waitlist"><a>${counts}</a></span>
        </div>`;
    const responses = [
        '<div class="course" id="CCJS100"></div>',
        `<div class="course-sections" id="CCJS100">
            ${section("0101", holdfile)}
            ${section("0102", waitlist)}
            ${section("0103", waitlist + holdfile)}
            ${section("0104", "")}
            ${section("0105", holdfile + waitlist)}
            ${section("0106", '<span class="waitlist-count">5</span><span class="waitlist-count">7</span>')}
        </div>`
    ];
    t.mock.method(axios, "create", () => ({get: async () => ({data: responses.shift()})}));
    const {scrapeDepartment} = require("../lib/scraper/scraper");
    const {data: {CCJS100}} = await scrapeDepartment("202701", "CCJS");
    assert.deepEqual(Object.values(CCJS100.sections).map(s => [s.waitlist, s.holdfile]),
        [[0, 3], [2, 0], [2, 3], [0, 0], [2, 3], [5, 7]]);
});

test("department-contact courses remain in the cached listing without sections", async t => {
    const urls = [];
    t.mock.method(axios, "create", () => ({get: async url => {
        urls.push(url);
        return {data: url.includes("/sections?")
            ? '<div class="course-sections" id="PLCY100"><div class="section"><span class="section-id">0101</span><span class="open-seats-count">1</span><span class="total-seats-count">10</span></div></div>'
            : '<div class="course" id="PLCY100"><span class="course-title">Policy</span></div><div class="course" id="PLCY899"><span class="course-title">Research</span><div class="individual-instruction-message">Contact department for information to register for this course.</div></div>'};
    }}));
    delete require.cache[require.resolve("../lib/scraper/scraper")];
    const {scrapeDepartment} = require("../lib/scraper/scraper");
    const first = await scrapeDepartment("202701", "PLCY");
    assert.equal(typeof first.listingFetchedAt, "number");
    assert.deepEqual(first.data.PLCY899, {
        course: "PLCY899", name: "Research", description: "<none>",
        individualInstructionMessage: "Contact department for information to register for this course.", sections: {}
    });
    const second = await scrapeDepartment("202701", "PLCY", {latest: first.data, listingFetchedAt: first.listingFetchedAt});
    assert.deepEqual(second, first);
    assert.equal(urls.length, 3);
    assert.match(urls[2], /\/sections\?/);
});

test("other missing courses invalidate the listing cache", async t => {
    t.mock.method(axios, "create", () => ({get: async url => ({data: url.includes("/sections?")
        ? '<div class="course-sections" id="PLCY100"></div>'
        : '<div class="course" id="PLCY100"></div><div class="course" id="PLCY200"></div>'})}));
    delete require.cache[require.resolve("../lib/scraper/scraper")];
    const {scrapeDepartment} = require("../lib/scraper/scraper");
    const result = await scrapeDepartment("202701", "PLCY");
    assert.equal(result.listingFetchedAt, null);
    assert.deepEqual(Object.keys(result.data), ["PLCY100"]);
});

test("an empty sections response does not replace ordinary courses with contact courses", async t => {
    t.mock.method(axios, "create", () => ({get: async url => ({data: url.includes("/sections?")
        ? ""
        : '<div class="course" id="PLCY100"></div><div class="course" id="PLCY899"><div class="individual-instruction-message">Contact the department.</div></div>'})}));
    delete require.cache[require.resolve("../lib/scraper/scraper")];
    const {scrapeDepartment} = require("../lib/scraper/scraper");
    const result = await scrapeDepartment("202701", "PLCY");
    assert.deepEqual(result, {data: {}, listingFetchedAt: null});
});

test("an empty sections response retains a department containing only contact courses", async t => {
    t.mock.method(axios, "create", () => ({get: async url => ({data: url.includes("/sections?")
        ? ""
        : '<div class="course" id="PLCY899"><div class="individual-instruction-message">Contact the department.</div></div>'})}));
    delete require.cache[require.resolve("../lib/scraper/scraper")];
    const {scrapeDepartment} = require("../lib/scraper/scraper");
    const result = await scrapeDepartment("202701", "PLCY");
    assert.equal(result.data.PLCY899.individualInstructionMessage, "Contact the department.");
    assert.deepEqual(result.data.PLCY899.sections, {});
    assert.equal(typeof result.listingFetchedAt, "number");
});
