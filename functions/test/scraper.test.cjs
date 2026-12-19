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
    const {getSectionInformation} = require("../lib/scraper/scraper");
    const {CCJS100} = await getSectionInformation("202701", "CCJS");
    assert.deepEqual(Object.values(CCJS100.sections).map(s => [s.waitlist, s.holdfile]),
        [[0, 3], [2, 0], [2, 3], [0, 0], [2, 3], [5, 7]]);
});
