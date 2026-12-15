/* js/pages/lstm_page.js - Halaman LSTM: DAP Controller (1-42 Hari), Prediksi 4 Hari Ke Depan (T+1 s.d. T+4),
   Penghitung, Tabel Ringkasan, dan Kurva Longitudinal Tersinkronisasi Otomatis dengan Upload/Latih CNN.
*/
(function () {
    'use strict';

    var DAP_MIN = 1;
    var DAP_MAX = 42;
    var HARVEST_TARGET_DEFAULT = 42;
    var CIRC = 339.3; // 2 * Math.PI * 54

    var BOTANICAL_SVGS = {
        sprout: '<svg viewBox="0 0 40 40" fill="none" class="botanic-stage-svg sprout" xmlns="http://www.w3.org/2000/svg" style="width:34px;height:34px;display:inline-block;vertical-align:middle">' +
            '<circle cx="20" cy="20" r="18" fill="rgba(163,230,53,0.16)" stroke="#a3e635" stroke-width="1.5" stroke-dasharray="2 2"/>' +
            '<path d="M20 30V21" stroke="#84cc16" stroke-width="2.4" stroke-linecap="round"/>' +
            '<path d="M20 23C17 19 13 20 12 22.5C11.5 25 16 26.5 20 23Z" fill="#bef264" stroke="#65a30d" stroke-width="1.2"/>' +
            '<ellipse cx="20" cy="30" rx="4.5" ry="2.5" fill="#65a30d"/>' +
            '</svg>',
        expanding: '<svg viewBox="0 0 40 40" fill="none" class="botanic-stage-svg expanding" xmlns="http://www.w3.org/2000/svg" style="width:34px;height:34px;display:inline-block;vertical-align:middle">' +
            '<circle cx="20" cy="20" r="18" fill="rgba(56,189,248,0.16)" stroke="#38bdf8" stroke-width="1.5"/>' +
            '<path d="M20 33V14" stroke="#0284c7" stroke-width="2.5" stroke-linecap="round"/>' +
            '<path d="M20 25C13 18 6 21 5 27C4 32 12 34 20 25Z" fill="#38bdf8" stroke="#0284c7" stroke-width="1.2"/>' +
            '<path d="M20 21C27 14 34 17 35 23C36 28 28 30 20 21Z" fill="#34d399" stroke="#059669" stroke-width="1.2"/>' +
            '<path d="M20 13C16 8 11 9 10 12C9 15 15 17 20 13Z" fill="#7dd3fc" stroke="#0284c7" stroke-width="1"/>' +
            '</svg>',
        crisphead: '<svg viewBox="0 0 40 40" fill="none" class="botanic-stage-svg crisphead" xmlns="http://www.w3.org/2000/svg" style="width:34px;height:34px;display:inline-block;vertical-align:middle">' +
            '<circle cx="20" cy="20" r="18" fill="rgba(234,179,8,0.18)" stroke="#eab308" stroke-width="1.5"/>' +
            '<path d="M10 23C7 18 11 12 17 12C19 9 23 9 26 12C32 12 36 18 33 23C35 28 30 34 24 33C22 35 18 35 15 33C9 34 5 28 10 23Z" fill="#22c55e" stroke="#15803d" stroke-width="1.3"/>' +
            '<path d="M13 22C11 17 15 14 20 14C25 14 28 17 27 22C28 26 25 30 20 30C15 30 12 26 13 22Z" fill="#86efac" stroke="#16a34a" stroke-width="1.2"/>' +
            '<path d="M17 21C16 18 17 16 20 16C23 16 24 18 23 21C24 24 22 25 20 25C18 25 16 24 17 21Z" fill="#facc15" stroke="#ca8a04" stroke-width="1"/>' +
            '</svg>',
        harvest: '<svg viewBox="0 0 40 40" fill="none" class="botanic-stage-svg harvest-prime" xmlns="http://www.w3.org/2000/svg" style="width:34px;height:34px;display:inline-block;vertical-align:middle">' +
            '<circle cx="20" cy="20" r="18" fill="rgba(34,197,94,0.25)" stroke="#22c55e" stroke-width="1.8"/>' +
            '<path d="M8 22C5 15 11 9 17 10C20 7 24 7 27 10C33 9 38 15 35 22C38 29 33 36 26 35C23 37 18 37 14 35C7 36 3 29 8 22Z" fill="#15803d" stroke="#166534" stroke-width="1.3"/>' +
            '<path d="M12 22C10 17 14 13 20 13C26 13 30 17 28 22C30 27 26 31 20 31C14 31 10 27 12 22Z" fill="#22c55e" stroke="#15803d" stroke-width="1.3"/>' +
            '<path d="M15 22C14 19 17 15 20 15C23 15 26 19 25 22C26 25 23 28 20 28C17 28 14 25 15 22Z" fill="#86efac" stroke="#16a34a" stroke-width="1.1"/>' +
            '<path d="M20 3L21.5 6.5L25 7L22.5 9.5L23 13L20 11.2L17 13L17.5 9.5L15 7L18.5 6.5L20 3Z" fill="#fbbf24" stroke="#d97706" stroke-width="0.8"/>' +
            '</svg>'
    };

    var STEP_THEMES = [
        { step: 1, icon: BOTANICAL_SVGS.sprout, badgeColor: '#a3e635', badgeBg: 'rgba(163,230,53,0.16)', color: '--ok' },
        { step: 2, icon: BOTANICAL_SVGS.expanding, badgeColor: '#38bdf8', badgeBg: 'rgba(56,189,248,0.16)', color: '--ok' },
        { step: 3, icon: BOTANICAL_SVGS.crisphead, badgeColor: '#facc15', badgeBg: 'rgba(234,179,8,0.16)', color: '--dry' },
        { step: 4, icon: BOTANICAL_SVGS.harvest, badgeColor: '#4ade80', badgeBg: 'rgba(34,197,94,0.22)', color: '--bad' }
    ];

    function clampDap(v) {
        var n = Math.round(Number(v) || 1);
        return Math.max(DAP_MIN, Math.min(DAP_MAX, n));
    }

    function stageForDay(dayVal) {
        var d = clampDap(dayVal);
        if (d <= 21) return { name: 'Bibit', color: '--ok', short: 'Bibit', badgeColor: '#38bdf8', badgeBg: 'rgba(56,189,248,0.16)' };
        if (d <= 34) return { name: 'Mendekati Panen', color: '--dry', short: 'Mendekati Panen', badgeColor: '#facc15', badgeBg: 'rgba(234,179,8,0.16)' };
        return { name: 'Siap Panen', color: '--bad', short: 'Siap Panen', badgeColor: '#4ade80', badgeBg: 'rgba(34,197,94,0.22)' };
    }

    function growthCategory(pct, dayVal) {
        if (dayVal !== undefined && dayVal !== null) return stageForDay(dayVal);
        if (pct < 55) return stageForDay(15);
        if (pct < 80) return stageForDay(28);
        return stageForDay(40);
    }

    function todayIsoLocal() {
        if (window.SeladaDecCalendar) return window.SeladaDecCalendar.fromTimestamp(Date.now());
        var d = new Date();
        var offMs = d.getTime() - d.getTimezoneOffset() * 60000;
        return new Date(offMs).toISOString().slice(0, 10);
    }

    function addDaysIso(baseIso, offsetDays) {
        var parts = String(baseIso || todayIsoLocal()).split('-');
        var y = Number(parts[0]) || 2026;
        var m = (Number(parts[1]) || 1) - 1;
        var d = Number(parts[2]) || 1;
        var dt = new Date(y, m, d + (Number(offsetDays) || 0), 12, 0, 0);
        var iso = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
        return {
            iso: iso,
            shortLabel: dt.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' }),
            dayMonth: dt.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
        };
    }

    function sigmoidAct(z) { return 1 / (1 + Math.exp(-z)); }
    function tanhAct(z) {
        if (Math.tanh) return Math.tanh(z);
        var e2 = Math.exp(2 * z);
        return (e2 - 1) / (e2 + 1);
    }
    function atanhAct(v) {
        var c = Math.max(-0.985, Math.min(0.985, v));
        return 0.5 * Math.log((1 + c) / (1 - c));
    }

    window.SeladaModules = window.SeladaModules || [];
    window.SeladaModules.push(function (core) {

        var $ = function (s) { return document.querySelector(s); };
        var TIMELINE_KEY = 'selada_lstm_cnn_timeline_v2';
        var DAP_STORAGE_KEY = 'selada_current_dap_v1';
        var AUTO_DAP_KEY = 'selada_lstm_auto_dap_v1';

        var DEFAULT_DAP = 1;
        var autoDapMode = (function () {
            try { return localStorage.getItem(AUTO_DAP_KEY) === '1'; } catch (e) { return false; }
        })();
        var harvestDay = HARVEST_TARGET_DEFAULT;
        var cardImages = { 1: null, 2: null, 3: null, 4: null };
        var cnnTimeline = {
            startTs: null,
            inputDate: todayIsoLocal(),
            sliderDay: DEFAULT_DAP,
            sliderActive: false,
            activePct: 0,
            lastImgDataUrl: '',
            slots: { 1: null, 2: null, 3: null, 4: null },
            byDate: {},
            curvePoints: {},
            deletedSlots: {},
            deletedForecastSteps: {},
            dailyForecast: [],
            clearedByUser: false
        };
        var forwardCardsData = [];
        var dailyForecastRows = [];
        var currentModalDay = 1;
        var targetUploadDay = 1;

        function saveLSTMCardData() {
            try {
                localStorage.setItem('selada_lstm_card_images', JSON.stringify(cardImages));
                localStorage.setItem(TIMELINE_KEY, JSON.stringify(cnnTimeline));
                localStorage.setItem(DAP_STORAGE_KEY, String(clampDap(cnnTimeline.sliderDay || DEFAULT_DAP)));
            } catch (e) { }
            if (core && core.backupNow) core.backupNow('lstm');
        }

        function currentSensorSnapshot() {
            var r = (core && core.last) ? core.last() : null;
            if (!r && core && core.captured) {
                var caps = core.captured();
                if (Array.isArray(caps) && caps.length) r = caps[0];
            }
            if (!r) return { hasSensor: false, soil: 0, temp: 0, hum: 0 };
            return {
                hasSensor: true,
                soil: Number(r.tanah) || 0,
                temp: Number(r.suhu) || 0,
                hum: Number(r.udara) || 0
            };
        }

        /* ── Konversi DAP (Hari 1-42) -> Estimasi Kematangan (%) Terkontrol ── */
        function dapToMaturity(dapVal) {
            var target = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);
            var d = Math.max(DAP_MIN, Math.min(target, clampDap(dapVal)));
            // Persentase = round((day / target) * 100), misal 15/42 = 36%, 28/42 = 67%, 40/42 = 95%
            return Math.min(100, Math.max(1, Math.round((d / target) * 100)));
        }

        /* ── Mesin Prediksi TimeDistributed CNN-LSTM: Horizon 4 Hari Ke Depan (T+1 s.d. T+4) ── */
        function runTimeDistributedCnnLstm(cnn, overrideBasePct, overrideDap, overrideDate) {
            var snap = currentSensorSnapshot();
            var leafCm = cnn ? Number(cnn.leafWidthCm || 5.0) : 5.0;
            var targetMax = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);
            var startDap = clampDap(overrideDap !== undefined ? overrideDap : (cnnTimeline.sliderDay || DEFAULT_DAP));
            var baseDateIso = overrideDate || cnnTimeline.inputDate || todayIsoLocal();

            var rawPct = overrideBasePct !== undefined
                ? Number(overrideBasePct)
                : dapToMaturity(startDap, cnn);
            var basePct = Math.max(3, Math.min(98, rawPct));
            var greenPct = cnn ? Number(cnn.greenRatio || 85) : 85;

            var yObs = Math.max(0.04, basePct / 100.0);
            var xWidth = Math.min(1.05, Math.max(0.05, leafCm / 20.0));
            var xGreen = Math.min(1.0, Math.max(0.1, greenPct / 100.0));
            var xSoil = snap.hasSensor ? Math.max(0.2, Math.min(1.0, 1.0 - Math.abs(snap.soil - 71.5) / 45.0)) : 0.85;
            var xTemp = snap.hasSensor ? Math.max(0.2, Math.min(1.0, 1.0 - Math.abs(snap.temp - 26.0) / 16.0)) : 0.85;
            var xHum  = snap.hasSensor ? Math.max(0.2, Math.min(1.0, 1.0 - Math.abs(snap.hum - 70.0) / 40.0)) : 0.85;
            var xEnv  = 0.40 * xGreen + 0.25 * xSoil + 0.20 * xTemp + 0.15 * xHum;
            var uVec  = 0.45 * yObs + 0.30 * xWidth + 0.25 * xEnv;

            var wf_h = 0.25, wf_x = 0.30, bf = 3.25;
            var wi_h = 0.15, wi_x = 0.65, bi = -2.95;
            var wC_h = -0.15, wC_x = 0.85, bC = 0.35;
            var wo_h = 0.20, wo_x = 0.25, bo = 2.75;

            var oInit = sigmoidAct(wo_h * yObs + wo_x * uVec + bo);
            var hPrev = yObs;
            var CPrev = atanhAct(Math.max(0.04, Math.min(0.985, yObs / oInit)));

            var seq = [];
            var prevPct = basePct;

            // T+1, T+2, T+3, T+4 (Strict 4 hari ke depan setelah tanggal input T)
            // Laju kenaikan persentase pertumbuhan bervariasi secara organik berdasarkan kondisi ideal suhu & kelembapan tanah
            for (var step = 1; step <= 4; step++) {
                var f_t = sigmoidAct(wf_h * hPrev + wf_x * uVec + bf);
                var i_t = sigmoidAct(wi_h * hPrev + wi_x * xEnv + bi);
                var cTilde = tanhAct(wC_h * hPrev + wC_x * uVec + bC);
                var C_t = f_t * CPrev + i_t * cTilde;
                var o_t = sigmoidAct(wo_h * hPrev + wo_x * uVec + bo);
                var h_t = o_t * tanhAct(C_t);

                var futDap = Math.min(targetMax, startDap + step);
                var stageCurve = Math.sin(Math.min(1, futDap / targetMax) * Math.PI * 0.85 + 0.15);
                var envQuality = 0.55 * xSoil + 0.45 * xTemp; // 0.2 .. 1.0 berdasarkan ideal suhu & tanah
                var organicRate = (1.6 + 1.8 * envQuality + 0.6 * stageCurve + 0.35 * h_t) * (1 + (step - 1) * 0.04);
                var rawStepPct = Math.min(100, prevPct + Math.max(1.2, organicRate));
                var predPct = Math.min(100, Math.max(prevPct, Math.round(rawStepPct)));
                prevPct = predPct;
                var dInfo = addDaysIso(baseDateIso, step);
                var th = STEP_THEMES[step - 1];
                var cat = stageForDay(futDap);

                seq.push({
                    step: step,
                    day: step,
                    offsetLabel: 'T+' + step,
                    titleLabel: 'HARI +' + step,
                    dap: futDap,
                    hst: futDap,
                    isoDate: dInfo.iso,
                    dateStr: dInfo.shortLabel,
                    dayMonth: dInfo.dayMonth,
                    soil: snap.hasSensor ? snap.soil.toFixed(1) : '70.0',
                    temp: snap.hasSensor ? snap.temp.toFixed(1) : '26.0',
                    hum: snap.hasSensor ? snap.hum.toFixed(1) : '70.0',
                    pct: predPct,
                    stage: cat,
                    icon: th.icon,
                    badgeColor: th.badgeColor,
                    badgeBg: th.badgeBg,
                    color: th.color
                });

                CPrev = C_t;
                hPrev = h_t;
            }
            return { basePct: basePct, startDap: startDap, inputDate: baseDateIso, sequence: seq };
        }

        function ingestCnnToTimeline(cnn, opts) {
            opts = opts || {};
            if (!cnn || cnn.isLettuce === false) return;
            var ts = Number(cnn.timestamp) || Date.now();
            var targetIso = (cnn.trainDate && window.SeladaDecCalendar && window.SeladaDecCalendar.isValidDate(cnn.trainDate))
                ? cnn.trainDate
                : (window.SeladaDecCalendar ? window.SeladaDecCalendar.fromTimestamp(ts) : todayIsoLocal());
            cnnTimeline.inputDate = targetIso;
            if (!cnnTimeline.byDate || typeof cnnTimeline.byDate !== 'object') cnnTimeline.byDate = {};
            cnnTimeline.byDate[targetIso] = {
                file: cnn.file || 'citra_selada.jpg',
                trainDate: targetIso,
                leafWidthCm: Number(cnn.leafWidthCm || 0),
                greenRatio: Number(cnn.greenRatio || 0),
                maturityPct: Number(cnn.maturityPct || 0),
                imgDataUrl: cnn.imgDataUrl || '',
                isLettuce: true,
                timestamp: ts
            };

            // Hitung umur tanaman (HST / DAP) otomatis sesuai tanggal tanam bila trainDate tersedia
            var dateHst = Number(cnn.hst || 0);
            if (!(dateHst > 0) && targetIso && core && core.calcHst) {
                var parsedTargetMs = new Date(targetIso + 'T12:00:00+07:00').getTime();
                if (isFinite(parsedTargetMs)) dateHst = core.calcHst(parsedTargetMs);
            }
            var curDay = dateHst > 0 ? clampDap(dateHst) : clampDap(cnnTimeline.sliderDay || DEFAULT_DAP);
            if (!cnnTimeline.curvePoints || typeof cnnTimeline.curvePoints !== 'object') cnnTimeline.curvePoints = {};
            cnnTimeline.curvePoints[curDay] = {
                day: curDay,
                pct: Math.round(Number(cnn.maturityPct || dapToMaturity(curDay))),
                date: targetIso,
                ts: ts
            };

            // Jika Mode DAP Otomatis ON dan tidak memakai backdate eksplisit, majukan siklus hari & tanggal
            if (autoDapMode && !opts.silent && !cnn.trainDate) {
                curDay = clampDap(curDay + 1);
                cnnTimeline.sliderDay = curDay;
                cnnTimeline.sliderActive = true;
                if (window.SeladaDecCalendar) {
                    cnnTimeline.inputDate = window.SeladaDecCalendar.shiftValidDate(targetIso, 1);
                }
            } else {
                cnnTimeline.sliderDay = curDay;
                cnnTimeline.sliderActive = true;
            }

            var out = runTimeDistributedCnnLstm(cnn, undefined, cnnTimeline.sliderDay, cnnTimeline.inputDate);

            cnnTimeline.startTs = ts;
            cnnTimeline.activePct = out.basePct;
            if (cnn.imgDataUrl) cnnTimeline.lastImgDataUrl = cnn.imgDataUrl;
            cnnTimeline.clearedByUser = false;
            cnnTimeline.deletedSlots = {};
            cnnTimeline.deletedForecastSteps = {};
            if (!cnnTimeline.slots) cnnTimeline.slots = { 1: null, 2: null, 3: null, 4: null };

            out.sequence.forEach(function (item) {
                var k = item.step;
                if (cnn.imgDataUrl && !cardImages[k]) {
                    cardImages[k] = cnn.imgDataUrl;
                }
                cnnTimeline.slots[k] = {
                    step: k,
                    dap: item.dap,
                    isoDate: item.isoDate,
                    dateStr: item.dateStr,
                    pct: item.pct,
                    soil: item.soil,
                    temp: item.temp,
                    hum: item.hum,
                    img: cardImages[k] || cnn.imgDataUrl || cnnTimeline.lastImgDataUrl || '',
                    ts: ts
                };
            });

            cnnTimeline.dailyForecast = out.sequence;
            saveLSTMCardData();

            if (!opts.silent) {
                render();
                if (core && core.toast) {
                    core.toast('🧠 Foto CNN dilatih & disinkronkan ke LSTM + Kurva Longitudinal (T+1 s.d. T+4).');
                }
            }
        }

        function loadLSTMState() {
            try {
                var s = core.settings();
                harvestDay = clampDap(Number(s.harvestDay) || HARVEST_TARGET_DEFAULT);
            } catch (e) { harvestDay = HARVEST_TARGET_DEFAULT; }

            try {
                var rawImgs = localStorage.getItem('selada_lstm_card_images');
                if (rawImgs) {
                    var parsedImgs = JSON.parse(rawImgs);
                    if (parsedImgs && typeof parsedImgs === 'object') {
                        [1, 2, 3, 4].forEach(function (k) { cardImages[k] = parsedImgs[k] || null; });
                    }
                }
            } catch (e) { }

            try {
                var rawTl = localStorage.getItem(TIMELINE_KEY);
                if (rawTl) {
                    var parsedTl = JSON.parse(rawTl);
                    if (parsedTl && typeof parsedTl === 'object') {
                        cnnTimeline.startTs = parsedTl.startTs || null;
                        var rawDate = parsedTl.inputDate || todayIsoLocal();
                        cnnTimeline.inputDate = window.SeladaDecCalendar ? window.SeladaDecCalendar.nearestValidDate(rawDate) : rawDate;
                        cnnTimeline.sliderDay = clampDap(parsedTl.sliderDay || DEFAULT_DAP);
                        cnnTimeline.sliderActive = !!parsedTl.sliderActive;
                        cnnTimeline.activePct = Number(parsedTl.activePct) || 0;
                        cnnTimeline.lastImgDataUrl = parsedTl.lastImgDataUrl || '';
                        cnnTimeline.slots = parsedTl.slots || { 1: null, 2: null, 3: null, 4: null };
                        cnnTimeline.byDate = (parsedTl.byDate && typeof parsedTl.byDate === 'object') ? parsedTl.byDate : {};
                        cnnTimeline.curvePoints = (parsedTl.curvePoints && typeof parsedTl.curvePoints === 'object') ? parsedTl.curvePoints : {};
                        cnnTimeline.deletedSlots = (parsedTl.deletedSlots && typeof parsedTl.deletedSlots === 'object') ? parsedTl.deletedSlots : {};
                        cnnTimeline.deletedForecastSteps = (parsedTl.deletedForecastSteps && typeof parsedTl.deletedForecastSteps === 'object') ? parsedTl.deletedForecastSteps : {};
                        cnnTimeline.dailyForecast = Array.isArray(parsedTl.dailyForecast) ? parsedTl.dailyForecast : [];
                        cnnTimeline.clearedByUser = !!parsedTl.clearedByUser;
                    }
                }
            } catch (e) { }

            try {
                var savedDap = localStorage.getItem(DAP_STORAGE_KEY);
                if (savedDap !== null && savedDap !== '') {
                    cnnTimeline.sliderDay = clampDap(savedDap);
                    cnnTimeline.sliderActive = true;
                } else {
                    var hstEl = $('#lstmHst');
                    var domDap = hstEl ? Number(hstEl.textContent) : 0;
                    if (!cnnTimeline.sliderActive && domDap >= DAP_MIN && domDap <= DAP_MAX) {
                        cnnTimeline.sliderDay = clampDap(domDap);
                    }
                }
            } catch (e) { }

            var lastCnn = window.SeladaLastCNN;
            if (!lastCnn) {
                try { lastCnn = JSON.parse(localStorage.getItem('selada_last_cnn') || 'null'); } catch (e) { }
            }
            var hasSlot = !!(cnnTimeline.slots && (cnnTimeline.slots[1] || cnnTimeline.slots[2] || cnnTimeline.slots[3] || cnnTimeline.slots[4]));
            var isNewerCnn = !!(lastCnn && Number(lastCnn.timestamp || 0) > Number(cnnTimeline.startTs || 0));
            if (lastCnn && lastCnn.isLettuce === true && (!cnnTimeline.clearedByUser && (!hasSlot || isNewerCnn))) {
                ingestCnnToTimeline(lastCnn, { silent: true });
            }
        }

        function saveLSTMState() {
            try {
                var s = core.settings();
                s.harvestDay = clampDap(harvestDay);
                core.save();
            } catch (e) { }
        }

        function getEffectiveState() {
            var targetMax = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);
            var hasSlot = !!(cnnTimeline.slots && (cnnTimeline.slots[1] || cnnTimeline.slots[2] || cnnTimeline.slots[3] || cnnTimeline.slots[4]));
            var hasCnn = hasSlot || !!cnnTimeline.startTs;
            var dayIdx = Math.max(DAP_MIN, Math.min(targetMax, clampDap(cnnTimeline.sliderDay || DEFAULT_DAP)));

            if (!hasCnn && !cnnTimeline.sliderActive) {
                return { hasData: false, day: dayIdx, pct: 0, stage: null, source: 'standby', inputDate: cnnTimeline.inputDate || todayIsoLocal() };
            }

            var pct = dapToMaturity(dayIdx);
            var st = stageForDay(dayIdx);
            return {
                hasData: true,
                day: dayIdx,
                pct: pct,
                stage: st,
                source: hasCnn ? 'cnn_lstm' : 'slider',
                inputDate: cnnTimeline.inputDate || todayIsoLocal()
            };
        }

        function updateGauge(pct, isStandby, dayNum) {
            var st = growthCategory(pct, dayNum);
            var fill = $('#gaugeFill');
            if (fill) {
                var offset = CIRC * (1 - Math.min(100, Math.max(0, pct)) / 100);
                fill.style.strokeDashoffset = offset.toFixed(1);
                fill.style.stroke = isStandby ? 'var(--muted)' : 'var(' + st.color + ')';
            }
            var pctEl = $('#gaugePct'), stEl = $('#gaugeStage');
            if (pctEl) {
                pctEl.textContent = Math.round(pct) + '%';
                pctEl.style.color = isStandby ? '#94a3b8' : st.badgeColor;
            }
            if (stEl) {
                stEl.textContent = isStandby ? 'STANDBY (Menunggu CNN)' : st.name;
            }
        }

        function updateAgeDisplay() {
            var eff = getEffectiveState();
            var target = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);
            var dayNum = eff.day;
            var pct = eff.pct;
            var cat = eff.hasData ? eff.stage : { name: 'STANDBY', color: '--muted', badgeColor: '#94a3b8' };

            if ($('#lstmHst')) $('#lstmHst').textContent = dayNum;
            if ($('#lstmTargetInline')) $('#lstmTargetInline').textContent = target;
            if ($('#lstmSliderMaxLabel')) $('#lstmSliderMaxLabel').textContent = 'Maks: Hari ' + target;
            if ($('#lstmDayInput')) {
                $('#lstmDayInput').min = String(DAP_MIN);
                $('#lstmDayInput').max = String(target);
                if (document.activeElement !== $('#lstmDayInput')) {
                    $('#lstmDayInput').value = String(dayNum);
                }
            }
            if ($('#btnLstmDapMinus')) $('#btnLstmDapMinus').disabled = dayNum <= DAP_MIN;
            if ($('#btnLstmDapPlus')) $('#btnLstmDapPlus').disabled = dayNum >= target;
            if ($('#lstmDaySliderVal')) $('#lstmDaySliderVal').textContent = 'Hari Ke-' + dayNum;

            var pill = $('#lstmAgePill');
            if (pill) {
                pill.textContent = eff.hasData ? ('Hari Ke-' + dayNum + ' · ' + cat.short) : ('STANDBY (Hari Ke-' + dayNum + ')');
                pill.style.setProperty('--z', 'var(' + cat.color + ')');
                pill.style.color = cat.badgeColor;
            }

            var hintEl = $('#lstmAgeHint');
            if (hintEl) {
                if (!eff.hasData) {
                    hintEl.textContent = 'STANDBY: Unggah foto di CNN atau atur DAP Controller (Hari 1–' + target + ') untuk memulai prediksi T+1 s.d. T+4.';
                } else {
                    var rem = target - dayNum;
                    hintEl.textContent = 'DAP Hari ke-' + dayNum + ' dari ' + target + ' · ' + cat.name + (rem > 0 ? (' · Sisa ' + rem + ' hari menuju panen') : ' · Batas siklus 42 hari tercapai');
                }
            }

            var bar = $('#lstmAgeBar'), prog = $('#lstmAgeProgress');
            if (bar) bar.style.width = pct.toFixed(1) + '%';
            if (prog) prog.textContent = eff.hasData ? (Math.round(pct) + '% · ' + cat.name + ' (Hari Ke-' + dayNum + '/' + target + ')') : 'STANDBY: 0% (Menunggu Foto CNN)';

            updateGauge(pct, !eff.hasData, dayNum);
        }

        function renderDateSelectorBar() {
            var cal = window.SeladaDecCalendar;
            var baseIso = cal ? cal.nearestValidDate(cnnTimeline.inputDate || todayIsoLocal()) : (cnnTimeline.inputDate || todayIsoLocal());
            cnnTimeline.inputDate = baseIso;

            var inp = $('#lstmInputDate');
            if (inp && cal) {
                var allDates = cal.getDates();
                if (inp.tagName === 'SELECT') {
                    if (inp.options.length !== allDates.length) {
                        inp.innerHTML = allDates.map(function (dk) {
                            return '<option value="' + dk + '">' + cal.formatFull(dk) + '</option>';
                        }).join('');
                    }
                    if (inp.value !== baseIso) inp.value = baseIso;
                } else if (inp.value !== baseIso) {
                    inp.value = baseIso;
                }
            }

            var d1 = addDaysIso(baseIso, 1);
            var d4 = addDaysIso(baseIso, 4);
            var infoEl = $('#lstmDateForecastInfo');
            if (infoEl) {
                infoEl.textContent = 'Tanggal Acuan T = ' + addDaysIso(baseIso, 0).dayMonth + ' → Prediksi: ' + d1.dayMonth + ' (T+1) s.d. ' + d4.dayMonth + ' (T+4)';
            }

            var quickEl = $('#lstmDateQuickTabs');
            if (quickEl && cal) {
                var allD = cal.getDates();
                var curIdx = Math.max(0, allD.indexOf(baseIso));
                var startIdx = Math.max(0, Math.min(allD.length - 5, curIdx - 2));
                var slice = allD.slice(startIdx, startIdx + 5);
                quickEl.innerHTML = slice.map(function (dk) {
                    var active = dk === baseIso;
                    var hasCnn = !!(cnnTimeline.byDate && cnnTimeline.byDate[dk]);
                    return '<button type="button" class="cdf-tab' + (active ? ' active' : '') + (hasCnn ? ' has-data' : '') + '" data-lstm-date="' + dk + '" title="Pilih Tanggal Acuan ' + dk + '">' + cal.formatShort(dk) + '</button>';
                }).join('');
            }
            if ($('#btnLstmDatePrev') && cal) {
                var idxP = cal.getDates().indexOf(baseIso);
                $('#btnLstmDatePrev').disabled = idxP <= 0;
            }
            if ($('#btnLstmDateNext') && cal) {
                var datesN = cal.getDates();
                $('#btnLstmDateNext').disabled = datesN.indexOf(baseIso) >= datesN.length - 1;
            }
        }

        function computeFourDayCards() {
            var eff = getEffectiveState();
            var snap = currentSensorSnapshot();
            var baseIso = eff.inputDate || todayIsoLocal();
            var targetMax = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);

            if (!eff.hasData) {
                forwardCardsData = STEP_THEMES.map(function (th) {
                    var step = th.step;
                    var dInfo = addDaysIso(baseIso, step);
                    var futDap = Math.min(targetMax, eff.day + step);
                    return {
                        day: step,
                        step: step,
                        offsetLabel: 'T + ' + step,
                        titleLabel: 'HARI +' + step,
                        dateLabel: dInfo.shortLabel,
                        dayMonth: dInfo.dayMonth,
                        isoDate: dInfo.iso,
                        dap: futDap,
                        subText: dInfo.shortLabel + ' · Hari Ke-' + futDap,
                        locked: true,
                        standby: true,
                        statusPill: 'STANDBY',
                        pct: 0,
                        stageName: 'T+' + step,
                        svgIcon: th.icon,
                        soil: snap.hasSensor ? snap.soil.toFixed(1) : '0.0',
                        temp: snap.hasSensor ? snap.temp.toFixed(1) : '0.0',
                        hum: snap.hasSensor ? snap.hum.toFixed(1) : '0.0',
                        badgeColor: '#94a3b8',
                        badgeBg: 'rgba(100,116,139,0.18)',
                        color: '--muted',
                        recom: 'Unggah & latih foto di halaman CNN atau geser DAP Controller untuk menghitung prediksi T+' + step + ' (' + dInfo.shortLabel + ').'
                    };
                });
                return forwardCardsData;
            }

            var lastCnn = (cnnTimeline.byDate && cnnTimeline.byDate[baseIso]) || window.SeladaLastCNN;
            if (!lastCnn) { try { lastCnn = JSON.parse(localStorage.getItem('selada_last_cnn') || 'null'); } catch (e) { } }
            var out = runTimeDistributedCnnLstm(lastCnn, eff.pct, eff.day, baseIso);

            forwardCardsData = out.sequence.map(function (rw) {
                var k = rw.step;
                var isDel = cnnTimeline.deletedSlots && cnnTimeline.deletedSlots[k];
                if (isDel) {
                    return {
                        day: k,
                        step: k,
                        offsetLabel: 'T + ' + k,
                        titleLabel: 'HARI +' + k,
                        dateLabel: rw.dateStr,
                        dayMonth: rw.dayMonth,
                        isoDate: rw.isoDate,
                        dap: rw.dap,
                        subText: rw.dateStr + ' · DAP ' + rw.dap,
                        locked: true,
                        standby: true,
                        statusPill: 'Dihapus',
                        pct: 0,
                        stageName: 'Dihapus',
                        svgIcon: rw.icon,
                        soil: '0.0',
                        temp: '0.0',
                        hum: '0.0',
                        badgeColor: '#f87171',
                        badgeBg: 'rgba(239,68,68,0.14)',
                        color: '--bad',
                        recom: 'Prediksi Hari +' + k + ' (' + rw.dateStr + ') dihapus. Klik Ganti Foto atau Sinkronkan Ulang.'
                    };
                }

                return {
                    day: k,
                    step: k,
                    offsetLabel: 'T + ' + k,
                    titleLabel: 'HARI +' + k,
                    dateLabel: rw.dateStr,
                    dayMonth: rw.dayMonth,
                    isoDate: rw.isoDate,
                    dap: rw.dap,
                    subText: rw.dateStr + ' · Hari Ke-' + rw.dap,
                    locked: false,
                    standby: false,
                    statusPill: 'T+' + k + ' · Hari Ke-' + rw.dap,
                    pct: rw.pct,
                    stageName: rw.stage.name,
                    svgIcon: rw.icon,
                    soil: rw.soil,
                    temp: rw.temp,
                    hum: rw.hum,
                    badgeColor: rw.badgeColor,
                    badgeBg: rw.badgeBg,
                    color: rw.color,
                    recom: 'Prediksi TimeDistributed CNN-LSTM untuk ' + rw.dateStr + ' (T+' + k + ', Hari Ke-' + rw.dap + '): estimasi kematangan ' + rw.pct + '% (' + rw.stage.name + ').'
                };
            });
            return forwardCardsData;
        }

        function renderCounters(list) {
            var eff = getEffectiveState();
            var baseIso = eff.inputDate || todayIsoLocal();
            var d1 = addDaysIso(baseIso, 1);
            var d4 = addDaysIso(baseIso, 4);

            var active = (list || []).filter(function (c) { return !c.standby; });
            if ($('#lstmCntRange')) {
                $('#lstmCntRange').textContent = d1.dayMonth + ' – ' + d4.dayMonth;
            }
            if ($('#lstmCntRangeSub')) {
                $('#lstmCntRangeSub').textContent = 'Acuan T: ' + addDaysIso(baseIso, 0).dayMonth + ' · Hari Ke-' + eff.day + ' → ' + Math.min(clampDap(harvestDay), eff.day + 4);
            }
            if ($('#lstmCntDays')) {
                $('#lstmCntDays').textContent = active.length + ' Hari';
            }
            if (active.length) {
                var avg = active.reduce(function (s, c) { return s + Number(c.pct || 0); }, 0) / active.length;
                var lastCard = active[active.length - 1];
                if ($('#lstmCntAvgPct')) $('#lstmCntAvgPct').textContent = Math.round(avg) + '%';
                if ($('#lstmCntFinalPct')) $('#lstmCntFinalPct').textContent = lastCard.pct + '%';
                if ($('#lstmCntFinalDap')) $('#lstmCntFinalDap').textContent = 'Hari Ke-' + lastCard.dap + ' / ' + clampDap(harvestDay);
            } else {
                if ($('#lstmCntAvgPct')) $('#lstmCntAvgPct').textContent = '0%';
                if ($('#lstmCntFinalPct')) $('#lstmCntFinalPct').textContent = '0%';
                if ($('#lstmCntFinalDap')) $('#lstmCntFinalDap').textContent = 'Menunggu Tanggal Acuan / foto CNN';
            }
        }

        function renderMiniSparkline(stepNum) {
            var host = $('#miniGraphDay' + stepNum);
            if (!host) return;
            var W = Math.max(host.clientWidth || 180, 140), H = 36;
            var pcts = forwardCardsData.length === 4 ? forwardCardsData.map(function (f) { return f.pct; }) : [0, 0, 0, 0];

            var lbl = $('#miniGraphLabel' + stepNum);
            if (lbl) lbl.textContent = 'T+' + stepNum + ' (' + (pcts[stepNum - 1] || 0) + '%)';

            var pts = [];
            for (var i = 0; i < 4; i++) {
                var x = 8 + (i / 3) * (W - 16);
                var y = H - 6 - (pcts[i] / 100) * (H - 12);
                pts.push({ x: x, y: y });
            }
            var activePts = pts.slice(0, stepNum);
            var pathD = 'M' + activePts.map(function (p) { return p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join(' L');
            var areaD = pathD + ' L' + activePts[activePts.length - 1].x.toFixed(1) + ' ' + (H - 2) + ' L' + activePts[0].x.toFixed(1) + ' ' + (H - 2) + ' Z';

            var svg = '<svg width="100%" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" style="display:block;overflow:visible">';
            svg += '<path d="' + areaD + '" fill="rgba(34,197,94,0.18)"/>';
            svg += '<path d="' + pathD + '" fill="none" stroke="#22c55e" stroke-width="2.2" stroke-linecap="round"/>';
            pts.forEach(function (p, idx) {
                var isCur = (idx + 1) === stepNum;
                svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (isCur ? 4.5 : 2.5) + '" fill="' + (isCur ? '#4ade80' : '#10b981') + '"/>';
            });
            svg += '</svg>';
            host.innerHTML = svg;
        }

        function renderFourDayCards(list) {
            var eff = getEffectiveState();
            list.forEach(function (d) {
                var card = $('#cardDay' + d.day);
                if (card) card.style.opacity = d.locked ? '0.82' : '1';

                if ($('#dayTitle' + d.day)) $('#dayTitle' + d.day).textContent = d.titleLabel + ' (T+' + d.step + ')';
                if ($('#daySub' + d.day)) $('#daySub' + d.day).textContent = '(' + d.subText + ')';
                if ($('#pillDay' + d.day)) {
                    $('#pillDay' + d.day).textContent = d.statusPill;
                    $('#pillDay' + d.day).style.background = d.badgeBg;
                    $('#pillDay' + d.day).style.color = d.badgeColor;
                }
                if ($('#pctDay' + d.day))   $('#pctDay' + d.day).textContent = d.pct + '%';
                if ($('#iconDay' + d.day))  $('#iconDay' + d.day).innerHTML = d.svgIcon;
                if ($('#stageDay' + d.day)) $('#stageDay' + d.day).textContent = d.standby ? ('T+' + d.step) : d.stageName;
                if ($('#soilDay' + d.day))  $('#soilDay' + d.day).textContent = d.soil + ' %';
                if ($('#tempDay' + d.day))  $('#tempDay' + d.day).textContent = d.temp + ' °C';
                if ($('#humDay' + d.day))   $('#humDay' + d.day).textContent  = d.hum + ' %';

                renderMiniSparkline(d.day);

                var thumbImg = $('#leafImgThumb' + d.day);
                var thumbPh = $('#leafThumbPlaceholder' + d.day);
                var dateCnnPhoto = (cnnTimeline.byDate && cnnTimeline.byDate[eff.inputDate] && cnnTimeline.byDate[eff.inputDate].imgDataUrl)
                    || (window.SeladaCnnPhotosByDate && window.SeladaCnnPhotosByDate[eff.inputDate] && window.SeladaCnnPhotosByDate[eff.inputDate].imgDataUrl)
                    || '';
                var imgSrc = cardImages[d.day] || dateCnnPhoto || '';
                if (imgSrc && !d.standby) {
                    if (thumbImg) { thumbImg.src = imgSrc; thumbImg.style.display = 'block'; }
                    if (thumbPh) thumbPh.style.display = 'none';
                } else {
                    if (thumbImg) { thumbImg.removeAttribute('src'); thumbImg.style.display = 'none'; }
                    if (thumbPh) {
                        thumbPh.style.display = 'flex';
                        thumbPh.innerHTML = '<span style="font-size:11px;color:var(--muted)">Belum ada foto CNN</span>';
                    }
                }
            });

            var pipeBadge = $('#lstmPipelineBadge');
            if (pipeBadge) {
                if (!eff.hasData) {
                    pipeBadge.textContent = '⏸️ Standby · Menunggu Foto CNN';
                    pipeBadge.classList.add('standby');
                } else {
                    pipeBadge.textContent = '🧠 CNN-LSTM Aktif · Prediksi T+1 s.d. T+4';
                    pipeBadge.classList.remove('standby');
                }
            }
            var srcBadge = $('#lstmSourceBadge');
            if (srcBadge) {
                srcBadge.textContent = eff.hasData ? ('Aktif: Hari Ke-' + eff.day + ' (' + Math.round(eff.pct) + '%)') : 'Standby (Menunggu CNN)';
                srcBadge.style.setProperty('--z', eff.hasData ? 'var(--ok)' : 'var(--muted)');
            }
            var srcText = $('#lstmPredSrcText');
            if (srcText) {
                srcText.textContent = eff.hasData
                    ? ('Siklus 1–42 Hari · Tanggal Acuan T = ' + addDaysIso(eff.inputDate, 0).dayMonth + ' (Hari Ke-' + eff.day + ')')
                    : 'STANDBY (Otomatis berjalan ketika foto CNN dimasukkan)';
            }
            var curveBadge = $('#lstmLongCurveBadge');
            if (curveBadge) {
                curveBadge.textContent = eff.hasData
                    ? ('Aktif · Tersinkronisasi CNN (Hari Ke-' + eff.day + '/' + clampDap(harvestDay) + ')')
                    : 'Menunggu Sinkronisasi CNN';
            }
        }

        function computeDailyForecastRows() {
            var eff = getEffectiveState();
            if (!eff.hasData) {
                dailyForecastRows = [];
                return dailyForecastRows;
            }
            var baseIso = eff.inputDate || todayIsoLocal();
            var lastCnn = (cnnTimeline.byDate && cnnTimeline.byDate[baseIso]) || window.SeladaLastCNN;
            if (!lastCnn) { try { lastCnn = JSON.parse(localStorage.getItem('selada_last_cnn') || 'null'); } catch (e) { } }
            var out = runTimeDistributedCnnLstm(lastCnn, eff.pct, eff.day, baseIso);
            dailyForecastRows = out.sequence;
            return dailyForecastRows;
        }

        function renderSummaryTable() {
            var tbody = $('#lstmTableBody');
            if (!tbody) return;
            var delMap = (cnnTimeline && cnnTimeline.deletedForecastSteps) || {};
            var rows = computeDailyForecastRows().filter(function (rw) { return !delMap[rw.step]; });
            if (!rows.length) {
                tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:22px;color:var(--muted)">STANDBY: Unggah/latih foto di halaman CNN atau atur Siklus Tanaman untuk menampilkan prediksi 4 hari ke depan (T+1 s.d. T+4).</td></tr>';
                return;
            }
            tbody.innerHTML = rows.map(function (rw) {
                return '<tr>' +
                    '<td><b>Hari +' + rw.step + ' (' + rw.offsetLabel + ')</b></td>' +
                    '<td><span class="pill" style="--z:var(' + rw.stage.color + ')">Hari Ke-' + rw.dap + '</span></td>' +
                    '<td>' + rw.dateStr + ' <small style="color:var(--muted)">(' + rw.isoDate + ')</small></td>' +
                    '<td><b style="color:#38bdf8">' + rw.soil + ' %</b></td>' +
                    '<td>' + rw.temp + ' &deg;C</td>' +
                    '<td>' + rw.hum + ' %</td>' +
                    '<td><b style="color:' + rw.stage.badgeColor + ';font-size:14px">' + rw.pct + '%</b></td>' +
                    '<td><span class="pill" style="--z:var(' + rw.stage.color + ')">' + rw.stage.name + '</span></td>' +
                    '<td style="text-align:center"><button type="button" class="btn-row-del" data-del-lstm-step="' + rw.step + '">🗑️ Hapus</button></td>' +
                '</tr>';
            }).join('');
        }

        function downloadLstmTableExcel() {
            var delMap = (cnnTimeline && cnnTimeline.deletedForecastSteps) || {};
            var rows = (dailyForecastRows.length ? dailyForecastRows : computeDailyForecastRows()).filter(function (rw) { return !delMap[rw.step]; });
            if (!rows.length) {
                core.toast('Belum ada data prediksi LSTM untuk diunduh. Unggah foto CNN terlebih dahulu.');
                return;
            }
            var aoa = [['Horizon', 'Hari Ke-', 'Tanggal Prediksi', 'ISO', 'Kelembaban Tanah (%)', 'Suhu (°C)', 'Kelembaban Udara (%)', 'Kematangan (%)', 'Kategori Pertumbuhan']];
            rows.forEach(function (r) {
                aoa.push(['Hari +' + r.step + ' (' + r.offsetLabel + ')', 'Hari Ke-' + r.dap, r.dateStr, r.isoDate, Number(r.soil), Number(r.temp), Number(r.hum), Number(r.pct), r.stage.name]);
            });
            var fname = 'prediksi_lstm_4hari_' + (cnnTimeline.inputDate || todayIsoLocal()) + '.xlsx';
            if (window.SeladaXlsx) {
                var blob = window.SeladaXlsx.build(aoa, 'Prediksi LSTM');
                window.SeladaXlsx.download(blob, fname);
                core.toast('Tabel ringkasan LSTM berhasil diunduh: ' + fname);
            } else {
                var csv = aoa.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
                var b = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fname.replace('.xlsx', '.csv');
                document.body.appendChild(a); a.click(); a.remove();
            }
        }

        function catmullRomLstmPath(pts, tension, yMin, yMax) {
            if (!pts || !pts.length) return '';
            if (pts.length === 1) return 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
            if (pts.length === 2) return 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1) + 'L' + pts[1].x.toFixed(1) + ' ' + pts[1].y.toFixed(1);
            var t = (tension !== undefined) ? tension : 0.4;
            var clampY = function (v) { return Math.max(yMin, Math.min(yMax, v)); };
            var d = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
            for (var i = 0; i < pts.length - 1; i++) {
                var p0 = pts[i === 0 ? 0 : i - 1];
                var p1 = pts[i];
                var p2 = pts[i + 1];
                var p3 = pts[i + 2 < pts.length ? i + 2 : pts.length - 1];
                var cp1x = p1.x + ((p2.x - p0.x) / 6) * (t * 2);
                var cp1y = clampY(p1.y + ((p2.y - p0.y) / 6) * (t * 2));
                var cp2x = p2.x - ((p3.x - p1.x) / 6) * (t * 2);
                var cp2y = clampY(p2.y - ((p3.y - p1.y) / 6) * (t * 2));
                d += 'C' + cp1x.toFixed(1) + ' ' + cp1y.toFixed(1) + ',' + cp2x.toFixed(1) + ' ' + cp2y.toFixed(1) + ',' + p2.x.toFixed(1) + ' ' + p2.y.toFixed(1);
            }
            return d;
        }

        function renderLongChart() {
            var host = $('#lstmLongChart');
            if (!host) return;
            var eff = getEffectiveState();
            var totalDays = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);
            var w = Math.max(host.clientWidth || 320, 320), h = 236;
            var m = { l: 44, r: 18, t: 18, b: 32 };
            var iw = w - m.l - m.r, ih = h - m.t - m.b;
            var X = function (d) { return m.l + ((Math.max(1, d) - 1) / Math.max(1, totalDays - 1)) * iw; };
            var Y = function (p) { return m.t + (1 - Math.max(0, Math.min(100, p)) / 100) * ih; };

            var out = '';
            [0, 25, 50, 75, 100].forEach(function (v) {
                var y = Y(v);
                out += '<line x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(255,255,255,0.08)"/>';
                out += '<text x="' + (m.l - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" fill="var(--muted)" font-size="10">' + v + '%</text>';
            });
            [1, 7, 14, 21, 28, 35, 42].forEach(function (xd) {
                if (xd <= totalDays) out += '<text x="' + X(xd).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle" fill="var(--muted)" font-size="10">D-' + xd + '</text>';
            });

            if (!eff.hasData) {
                out += '<text x="' + (w / 2) + '" y="' + (h / 2) + '" text-anchor="middle" fill="var(--muted)" font-size="12">📷 Standby: Unggah/latih foto CNN untuk mengaktifkan kurva pertumbuhan longitudinal (1–42 Hari)</text>';
                host.innerHTML = '<svg width="100%" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + out + '</svg>';
                return;
            }

            var seq = (dailyForecastRows && dailyForecastRows.length) ? dailyForecastRows : computeDailyForecastRows();
            var seqMap = {};
            seq.forEach(function (rw) { seqMap[rw.dap] = rw.pct; });
            var cPts = (cnnTimeline && cnnTimeline.curvePoints) || {};

            var pts = [];
            var lastPv = 0;
            for (var d = 1; d <= totalDays; d++) {
                var pv;
                if (d === eff.day) {
                    pv = eff.pct;
                } else if (cPts[d] && cPts[d].pct !== undefined) {
                    pv = Number(cPts[d].pct);
                } else if (seqMap[d] !== undefined) {
                    pv = seqMap[d];
                } else if (d < eff.day) {
                    var rPast = d / Math.max(1, eff.day);
                    var sPast = Math.pow(rPast, 0.92) * (1 + 0.08 * Math.sin(rPast * Math.PI));
                    pv = Math.max(2, sPast * eff.pct);
                } else {
                    var remDays = Math.max(1, totalDays - eff.day);
                    var ratio = (d - eff.day) / remDays;
                    var sFut = Math.sin(ratio * Math.PI * 0.5);
                    pv = eff.pct + (100 - eff.pct) * (0.65 * ratio + 0.35 * sFut);
                }
                pv = Math.min(100, Math.max(lastPv, pv));
                lastPv = pv;
                pts.push({ d: d, pct: pv, hasCnn: !!(cPts[d] && cPts[d].pct !== undefined) });
            }

            var histPts = pts.filter(function (p) { return p.d <= eff.day; });
            var futPts = pts.filter(function (p) { return p.d >= eff.day; });

            if (histPts.length >= 2) {
                var hSvgPts = histPts.map(function (p) { return { x: X(p.d), y: Y(p.pct) }; });
                var hd = catmullRomLstmPath(hSvgPts, 0.4, m.t, m.t + ih);
                out += '<path d="' + hd + '" fill="none" stroke="#10b981" stroke-width="2.6" stroke-linecap="round"/>';
            }
            if (futPts.length >= 2) {
                var fSvgPts = futPts.map(function (p) { return { x: X(p.d), y: Y(p.pct) }; });
                var fd = catmullRomLstmPath(fSvgPts, 0.4, m.t, m.t + ih);
                out += '<path d="' + fd + '" fill="none" stroke="#facc15" stroke-width="2" stroke-dasharray="5 3" stroke-linecap="round"/>';
            }

            // Plot titik real hasil upload CNN di kurva longitudinal
            pts.forEach(function (p) {
                if (p.hasCnn) {
                    out += '<circle cx="' + X(p.d).toFixed(1) + '" cy="' + Y(p.pct).toFixed(1) + '" r="4.2" fill="#4ade80" stroke="#052e16" stroke-width="1.2"/>';
                }
            });

            // Highlight T+1 .. T+4 forward points on the curve
            seq.forEach(function (rw) {
                var fx = X(rw.dap), fy = Y(rw.pct);
                out += '<circle cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" r="4" fill="' + rw.badgeColor + '" stroke="#07110d" stroke-width="1"/>';
            });

            var cx = X(eff.day), cy = Y(eff.pct);
            out += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="7" fill="#38bdf8" fill-opacity="0.28"/>';
            out += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4" fill="#38bdf8"/>';
            out += '<text x="' + Math.min(w - 175, Math.max(m.l + 4, cx + 8)).toFixed(1) + '" y="' + (m.t + 12) + '" fill="#38bdf8" font-size="11" font-weight="600">Hari Ke-' + eff.day + ' (' + Math.round(eff.pct) + '% · Sinkron CNN)</text>';

            host.innerHTML = '<svg width="100%" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + out + '</svg>';
        }

        function openDetailModal(stepNum) {
            var modal = $('#lstmDetailModalBackdrop');
            if (!modal) return;
            var list = forwardCardsData.length ? forwardCardsData : computeFourDayCards();
            var d = list[stepNum - 1] || list[0];
            if (!d) return;

            if ($('#lstmModalDayTitle')) $('#lstmModalDayTitle').textContent = 'Detail Prediksi ' + d.titleLabel + ' (' + d.offsetLabel + ' · ' + d.dateStr + ')';
            if ($('#lstmModalDaySub')) $('#lstmModalDaySub').textContent = d.recom;
            if ($('#lstmMdlIcon')) $('#lstmMdlIcon').innerHTML = d.svgIcon;
            if ($('#lstmMdlStageBadge')) {
                $('#lstmMdlStageBadge').textContent = d.stageName;
                $('#lstmMdlStageBadge').style.background = d.badgeBg;
                $('#lstmMdlStageBadge').style.color = d.badgeColor;
            }
            if ($('#lstmMdlPct')) {
                $('#lstmMdlPct').textContent = d.pct + '% (' + d.statusPill + ')';
                $('#lstmMdlPct').style.color = d.badgeColor;
            }
            if ($('#lstmMdlDate')) $('#lstmMdlDate').textContent = 'Tanggal Prediksi: ' + d.dateStr + ' (Hari Ke-' + d.dap + ')';
            if ($('#lstmMdlSoil')) $('#lstmMdlSoil').textContent = d.soil + ' %';
            if ($('#lstmMdlTemp')) $('#lstmMdlTemp').textContent = d.temp + ' °C';
            if ($('#lstmMdlHum'))  $('#lstmMdlHum').textContent  = d.hum + ' %';
            if ($('#lstmMdlRecomText')) $('#lstmMdlRecomText').textContent = d.recom;

            currentModalDay = d.day;
            var mdlImg = $('#lstmMdlLeafImg'), mdlPh = $('#lstmMdlLeafPlaceholder');
            var imgSrc = cardImages[d.day]
                || (cnnTimeline.slots && cnnTimeline.slots[d.day] && cnnTimeline.slots[d.day].img)
                || cnnTimeline.lastImgDataUrl
                || '';
            if ($('#lstmMdlLeafDayBadge')) $('#lstmMdlLeafDayBadge').textContent = d.offsetLabel;
            if (imgSrc && !d.standby) {
                if (mdlImg) { mdlImg.src = imgSrc; mdlImg.style.display = 'block'; }
                if (mdlPh) mdlPh.style.display = 'none';
                if ($('#lstmMdlLeafStatus')) $('#lstmMdlLeafStatus').textContent = 'Citra prediksi ' + d.offsetLabel + ' tersimpan.';
            } else {
                if (mdlImg) mdlImg.style.display = 'none';
                if (mdlPh) mdlPh.style.display = 'flex';
                if ($('#lstmMdlLeafStatus')) $('#lstmMdlLeafStatus').textContent = 'Belum ada citra khusus untuk prediksi ' + d.offsetLabel + '.';
            }

            modal.hidden = false;
        }

        function closeDetailModal() {
            var modal = $('#lstmDetailModalBackdrop');
            if (modal) modal.hidden = true;
        }

        function render() {
            updateAgeDisplay();
            renderDateSelectorBar();
            var list = computeFourDayCards();
            renderCounters(list);
            renderFourDayCards(list);
            renderSummaryTable();
            renderLongChart();
        }

        function shiftInputDate(delta) {
            var cur = cnnTimeline.inputDate || todayIsoLocal();
            var nextIso = window.SeladaDecCalendar
                ? window.SeladaDecCalendar.shiftValidDate(cur, delta)
                : addDaysIso(cur, delta).iso;
            cnnTimeline.inputDate = nextIso;
            cnnTimeline.clearedByUser = false;
            saveLSTMCardData();
            render();
        }

        function setDapValue(val) {
            var target = clampDap(harvestDay || HARVEST_TARGET_DEFAULT);
            var next = Math.max(DAP_MIN, Math.min(target, clampDap(val)));
            cnnTimeline.sliderDay = next;
            cnnTimeline.sliderActive = true;
            cnnTimeline.clearedByUser = false;
            saveLSTMCardData();
            render();
        }

        function setupBindings() {
            var harvestInput = $('#lstmHarvestDay');
            if (harvestInput) {
                harvestInput.min = String(DAP_MIN);
                harvestInput.max = String(DAP_MAX);
                harvestInput.value = String(clampDap(harvestDay));
            }

            if ($('#lstmSaveHarvest')) {
                $('#lstmSaveHarvest').addEventListener('click', function () {
                    var val = harvestInput ? Number(harvestInput.value) : HARVEST_TARGET_DEFAULT;
                    if (!val || val < DAP_MIN || val > DAP_MAX) {
                        core.toast('Batas siklus DAP adalah Hari 1 hingga 42.');
                        return;
                    }
                    harvestDay = clampDap(val);
                    if (harvestInput) harvestInput.value = String(harvestDay);
                    if (cnnTimeline.sliderDay > harvestDay) cnnTimeline.sliderDay = harvestDay;
                    saveLSTMState();
                    saveLSTMCardData();
                    core.toast('Target siklus DAP disimpan: ' + harvestDay + ' hari (maks. 42 hari).');
                    render();
                });
            }

            if ($('#btnLstmDapMinus')) {
                $('#btnLstmDapMinus').addEventListener('click', function () {
                    setDapValue((Number(cnnTimeline.sliderDay) || DEFAULT_DAP) - 1);
                });
            }
            if ($('#btnLstmDapPlus')) {
                $('#btnLstmDapPlus').addEventListener('click', function () {
                    setDapValue((Number(cnnTimeline.sliderDay) || DEFAULT_DAP) + 1);
                });
            }
            function syncAutoDapToggleUI() {
                var btn = $('#btnLstmAutoDapToggle');
                var bdg = $('#lstmAutoDapBadge');
                if (btn) {
                    btn.classList.toggle('is-on', !!autoDapMode);
                    btn.setAttribute('aria-checked', String(!!autoDapMode));
                }
                if (bdg) {
                    bdg.textContent = autoDapMode ? 'AUTO DAP: ON' : 'AUTO DAP: OFF';
                }
            }
            syncAutoDapToggleUI();
            if ($('#btnLstmAutoDapToggle')) {
                $('#btnLstmAutoDapToggle').addEventListener('click', function () {
                    autoDapMode = !autoDapMode;
                    try { localStorage.setItem(AUTO_DAP_KEY, autoDapMode ? '1' : '0'); } catch (e) { }
                    syncAutoDapToggleUI();
                    core.toast(autoDapMode
                        ? '🔄 Mode DAP Otomatis ON: siklus maju otomatis setelah setiap upload CNN.'
                        : '✋ Mode DAP Manual OFF: atur hari & tanggal secara manual.');
                });
            }
            if ($('#lstmDayInput')) {
                $('#lstmDayInput').addEventListener('change', function () {
                    setDapValue(this.value);
                });
                $('#lstmDayInput').addEventListener('input', function () {
                    var raw = Number(this.value);
                    if (raw >= DAP_MIN && raw <= clampDap(harvestDay)) {
                        setDapValue(raw);
                    }
                });
            }

            if ($('#btnLstmDatePrev')) {
                $('#btnLstmDatePrev').addEventListener('click', function () { shiftInputDate(-1); });
            }
            if ($('#btnLstmDateNext')) {
                $('#btnLstmDateNext').addEventListener('click', function () { shiftInputDate(1); });
            }
            if ($('#lstmInputDate')) {
                $('#lstmInputDate').addEventListener('change', function () {
                    if (!this.value) return;
                    cnnTimeline.inputDate = window.SeladaDecCalendar ? window.SeladaDecCalendar.nearestValidDate(this.value) : this.value;
                    cnnTimeline.clearedByUser = false;
                    saveLSTMCardData();
                    render();
                });
            }
            if ($('#lstmDateQuickTabs')) {
                $('#lstmDateQuickTabs').addEventListener('click', function (e) {
                    var btn = e.target.closest('[data-lstm-date]');
                    if (!btn) return;
                    var iso = btn.getAttribute('data-lstm-date');
                    if (!iso) return;
                    cnnTimeline.inputDate = window.SeladaDecCalendar ? window.SeladaDecCalendar.nearestValidDate(iso) : iso;
                    cnnTimeline.clearedByUser = false;
                    saveLSTMCardData();
                    render();
                });
            }

            function clearAllCards(msg) {
                cnnTimeline = {
                    startTs: null,
                    inputDate: todayIsoLocal(),
                    sliderDay: DEFAULT_DAP,
                    sliderActive: false,
                    activePct: 0,
                    lastImgDataUrl: '',
                    slots: { 1: null, 2: null, 3: null, 4: null },
                    byDate: {},
                    deletedSlots: {},
                    deletedForecastSteps: {},
                    dailyForecast: [],
                    clearedByUser: true
                };
                cardImages = { 1: null, 2: null, 3: null, 4: null };
                saveLSTMCardData();
                render();
                core.toast(msg || 'Semua kartu prediksi 4 hari LSTM dihapus (Standby).');
            }

            function deleteForwardCard(stepNum) {
                var p = Math.max(1, Math.min(4, Number(stepNum) || 1));
                if (!cnnTimeline.slots) cnnTimeline.slots = { 1: null, 2: null, 3: null, 4: null };
                if (!cnnTimeline.deletedSlots) cnnTimeline.deletedSlots = {};
                cnnTimeline.slots[p] = null;
                cnnTimeline.deletedSlots[p] = true;
                cardImages[p] = null;
                var allDeleted = [1, 2, 3, 4].every(function (k) {
                    return cnnTimeline.deletedSlots[k];
                });
                if (allDeleted) {
                    clearAllCards('Semua kartu prediksi T+1 s.d. T+4 telah dihapus.');
                    return;
                }
                saveLSTMCardData();
                render();
                core.toast('Data kartu prediksi T+' + p + ' dihapus.');
            }

            if ($('#btnLstmClearAllDays')) {
                $('#btnLstmClearAllDays').addEventListener('click', async function () {
                    if (core.isReadOnly && core.isReadOnly()) {
                        core.toast('Mode User (Read-Only): Hanya Admin yang dapat menghapus data prediksi.');
                        return;
                    }
                    var ok = core.confirmAction
                        ? await core.confirmAction('Hapus Semua Prediksi LSTM', 'Hapus seluruh kartu prediksi 4 hari ke depan (T+1 s.d. T+4) dan reset ke Standby?')
                        : window.confirm('Hapus semua kartu prediksi LSTM?');
                    if (!ok) return;
                    clearAllCards('🗑️ Semua kartu prediksi LSTM berhasil dihapus.');
                });
            }

            if ($('#btnRunLstmPredict')) {
                $('#btnRunLstmPredict').addEventListener('click', function () {
                    try {
                var savedDap = localStorage.getItem(DAP_STORAGE_KEY);
                if (savedDap !== null && savedDap !== '') {
                    cnnTimeline.sliderDay = clampDap(savedDap);
                    cnnTimeline.sliderActive = true;
                } else {
                    var hstEl = $('#lstmHst');
                    var domDap = hstEl ? Number(hstEl.textContent) : 0;
                    if (!cnnTimeline.sliderActive && domDap >= DAP_MIN && domDap <= DAP_MAX) {
                        cnnTimeline.sliderDay = clampDap(domDap);
                    }
                }
            } catch (e) { }

            var lastCnn = window.SeladaLastCNN;
                    if (!lastCnn) { try { lastCnn = JSON.parse(localStorage.getItem('selada_last_cnn') || 'null'); } catch (e) { } }
                    if (!lastCnn || lastCnn.isLettuce === false) {
                        core.toast('Unggah foto selada keriting di halaman CNN terlebih dahulu agar LSTM otomatis memprediksi.');
                        return;
                    }
                    ingestCnnToTimeline(lastCnn);
                });
            }

            if ($('#btnLstmTableExcel')) {
                $('#btnLstmTableExcel').addEventListener('click', downloadLstmTableExcel);
            }
            if ($('#lstmTableRefresh')) {
                $('#lstmTableRefresh').addEventListener('click', function () {
                    if (cnnTimeline) {
                        cnnTimeline.deletedForecastSteps = {};
                        cnnTimeline.deletedSlots = {};
                    }
                    saveLSTMCardData();
                    render();
                    core.toast('Tabel & kartu prediksi 4 hari ke depan diperbarui.');
                });
            }
            if ($('#lstmTableBody')) {
                $('#lstmTableBody').addEventListener('click', async function (e) {
                    var b = e.target.closest('[data-del-lstm-step]');
                    if (!b) return;
                    if (core.isReadOnly && core.isReadOnly()) {
                        core.toast('Mode User (Read-Only): Hanya Admin yang dapat menghapus baris prediksi.');
                        return;
                    }
                    var step = Number(b.getAttribute('data-del-lstm-step'));
                    if (!step) return;
                    var ok = core.confirmAction
                        ? await core.confirmAction('Hapus Baris Prediksi LSTM', 'Hapus baris prediksi T+' + step + ' dari tabel ringkasan?')
                        : true;
                    if (!ok) return;
                    if (!cnnTimeline.deletedForecastSteps) cnnTimeline.deletedForecastSteps = {};
                    cnnTimeline.deletedForecastSteps[step] = true;
                    saveLSTMCardData();
                    renderSummaryTable();
                    core.toast('1 baris prediksi LSTM (T+' + step + ') dihapus.');
                });
            }

            var fileInput = $('#lstmLamFileInput');
            document.addEventListener('click', function (e) {
                var btnUpload = e.target.closest('.btn-card-upload-leaf');
                if (btnUpload && fileInput) {
                    e.preventDefault(); e.stopPropagation();
                    targetUploadDay = Number(btnUpload.dataset.day) || 1;
                    fileInput.click();
                    return;
                }
                var btnMdl = e.target.closest('#btnMdlUploadLeaf');
                if (btnMdl && fileInput) {
                    e.preventDefault(); e.stopPropagation();
                    targetUploadDay = currentModalDay || 1;
                    fileInput.click();
                    return;
                }
                var btnExp = e.target.closest('.btn-expand-vis');
                if (btnExp) {
                    openDetailModal(Number(btnExp.dataset.day) || 1);
                    return;
                }
                var btnDel = e.target.closest('.btn-card-delete');
                if (btnDel) {
                    e.preventDefault(); e.stopPropagation();
                    deleteForwardCard(Number(btnDel.dataset.day) || 1);
                }
            });

            if (fileInput) {
                fileInput.addEventListener('change', function () {
                    var file = this.files[0];
                    if (!file) return;
                    var day = targetUploadDay || 1;
                    var reader = new FileReader();
                    reader.onload = function (ev) {
                        cardImages[day] = ev.target.result;
                        if (cnnTimeline.deletedSlots) delete cnnTimeline.deletedSlots[day];
                        if (cnnTimeline.slots && cnnTimeline.slots[day]) {
                            cnnTimeline.slots[day].img = ev.target.result;
                        }
                        saveLSTMCardData();
                        render();
                        core.toast('Foto prediksi T+' + day + ' berhasil diperbarui.');
                    };
                    reader.readAsDataURL(file);
                    this.value = '';
                });
            }

            if ($('#btnCloseLstmModalTop')) $('#btnCloseLstmModalTop').addEventListener('click', closeDetailModal);
            if ($('#btnCloseLstmModalBottom')) $('#btnCloseLstmModalBottom').addEventListener('click', closeDetailModal);
            if ($('#lstmDetailModalBackdrop')) {
                $('#lstmDetailModalBackdrop').addEventListener('click', function (e) {
                    if (e.target === this) closeDetailModal();
                });
            }
        }

        return {
            id: 'lstm',
            o: 40,
            name: 'LSTM',
            sub: 'Prediksi 4 hari & kurva DAP',
            ic: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/>',
            init: function () {
                loadLSTMState();
                harvestDay = clampDap((core.settings && core.settings().harvestDay) || HARVEST_TARGET_DEFAULT);
                setupBindings();
                window.addEventListener('selada-cnn-updated', function (ev) {
                    ingestCnnToTimeline(ev && ev.detail);
                });
                window.addEventListener('selada-tabel-rekap-updated', function () {
                    render();
                });
                window.addEventListener('selada-cnn-date-changed', function () {
                    render();
                });
            },
            enter: function () {
                loadLSTMState();
                harvestDay = clampDap((core.settings && core.settings().harvestDay) || HARVEST_TARGET_DEFAULT);
                render();
            },
            render: function () {
                harvestDay = clampDap((core.settings && core.settings().harvestDay) || HARVEST_TARGET_DEFAULT);
                render();
            },
            leave: function () {
                closeDetailModal();
            }
        };
    });
})();
