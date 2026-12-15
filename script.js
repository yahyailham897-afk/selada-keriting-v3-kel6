(function () {
    'use strict';
    var $ = function (s, r) { return (r || document).querySelector(s); };
    var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

    // Reset awal satu kali untuk CNN & LSTM agar mulai dari kondisi kosong/standby hingga foto diunggah
    try {
        if (!localStorage.getItem('selada_cnn_lstm_clean_init_v3')) {
            [
                'selada_last_cnn',
                'selada_cnn_posneg_logs_v1',
                'selada_cnn_stored_photos_v1',
                'selada_cnn_uploaded_table_v1',
                'selada_cnn_comp_pred_v1',
                'selada_cnn_photos_by_date_v1',
                'selada_lstm_timeline_v1',
                'selada_lstm_card_images',
                'selada_lstm_dap_v1'
            ].forEach(function (k) { localStorage.removeItem(k); });
            window.SeladaLastCNN = null;
            window.SeladaCnnPhotosByDate = {};
            localStorage.setItem('selada_cnn_lstm_clean_init_v3', '1');
        }
    } catch (e) { }

    /* ================= Pengaturan ================= */
    var KEY = 'selada-dash-v3';
    var DEF = {
        firebase: 'https://smart-farming-selada-default-rtdb.asia-southeast1.firebasedatabase.app/kelompok2.json',
        poll: 2000, fetchN: 60, unit: 'C', clock: '24', theme: 'system',
        ver: 3, dry: 65, wet: 78, camIp: '', portalIp: '192.168.4.2', autoCam: true, autoSync: false,
        reportEmail: 'yahyailham897@gmail.com', reportEmail2: 'mhdhafidz36998@gmail.com', reportEmail3: 'jaudahdariah86@gmail.com',
        plantDate: '2026-11-21', plantLocked: true, plantMigrated12: true, harvestDay: 42,
        rules: { dry: { on: true }, wet: { on: true }, tmax: { on: true, v: 32 }, tmin: { on: true, v: 15 }, hmin: { on: true, v: 60 }, off: { on: true, v: 15 } }
    };
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function load() {
        var s = clone(DEF);
        try {
            var raw = localStorage.getItem(KEY);
            if (raw) {
                var o = JSON.parse(raw);
                Object.keys(o).forEach(function (k) {
                    if (k === 'rules') Object.keys(o.rules || {}).forEach(function (r) { s.rules[r] = Object.assign({}, s.rules[r] || {}, o.rules[r]); });
                    else s[k] = o[k];
                });
            }
        } catch (e) { }
        if (!s.reportEmail2) s.reportEmail2 = DEF.reportEmail2;
        if (!s.reportEmail3) s.reportEmail3 = DEF.reportEmail3;
        if (!s.plantDate || s.plantDate === '2026-11-28' || s.plantDate === '2026-11-22' || !s.plantMigrated12) {
            s.plantDate = DEF.plantDate;
            s.plantLocked = true;
            s.plantMigrated12 = true;
            try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { }
        }
        if (!s.harvestDay) s.harvestDay = 42;
        return s;
    }
    var S = load();
    function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } if (typeof scheduleAutoBackup === 'function') scheduleAutoBackup('settings'); }

    /* ================= Util ================= */
    var ZN = {
        dry: { name: 'Kering', v: '--dry' },
        ok: { name: 'Normal', v: '--ok' },
        wet: { name: 'Basah', v: '--wet' }
    };
    function zone(p) { return p <= S.dry ? 'dry' : (p >= S.wet ? 'wet' : 'ok'); }
    function hint(z) {
        if (z === 'dry') return 'Tanah kering (≤ ' + S.dry + '%). Pompa menyala.';
        if (z === 'ok') return 'Kondisi baik (' + S.dry + '–' + S.wet + '%). Pompa mati.';
        return 'Tanah basah (≥ ' + S.wet + '%). Pompa mati.';
    }
    function fmtT(t, short) {
        var d = new Date(t);
        if (S.clock === '12') return d.toLocaleTimeString('en-US', { hour12: true, hour: '2-digit', minute: '2-digit', second: short ? undefined : '2-digit' });
        return d.toLocaleTimeString('en-GB', short ? { hour: '2-digit', minute: '2-digit' } : undefined);
    }
    function fmtTimestamp(t) {
        var d = new Date(t || Date.now());
        if (isNaN(d.getTime())) return '—';
        try {
            var parts = new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Jakarta',
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', second: '2-digit',
                hour12: false
            }).formatToParts(d);
            var mp = {};
            parts.forEach(function (p) { mp[p.type] = p.value; });
            if (mp.year && mp.month && mp.day) {
                var hh = mp.hour === '24' ? '00' : mp.hour;
                return mp.year + '-' + mp.month + '-' + mp.day + ' ' + hh + ':' + mp.minute + ':' + mp.second;
            }
        } catch (e) { }
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' +
            String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
    }
    function escHtml(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function parsePlantDayUTC(dateStr) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || S.plantDate || '2026-11-21'));
        if (!m) return Date.UTC(2026, 10, 21);
        return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
    function calcHst(ms) {
        var d = new Date(ms || Date.now());
        var targetUTC = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
        var plantUTC = parsePlantDayUTC(S.plantDate);
        return Math.max(1, Math.round((targetUTC - plantUTC) / 86400000));
    }
    function stageForHst(hst, target) {
        var tgt = Number(target || S.harvestDay || 42);
        var pct = Math.min(100, Math.round((Math.max(1, hst) / Math.max(1, tgt)) * 100));
        var name = hst <= 21 ? 'Bibit' : (hst <= 34 ? 'Mendekati Panen' : 'Siap Panen');
        var col = hst <= 21 ? '--ok' : (hst <= 34 ? '--dry' : '--bad');
        return { name: name, pct: pct, color: col };
    }
    function fmtDate(t) { return new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }); }
    function tc(c) { return S.unit === 'F' ? c * 1.8 + 32 : c; }
    function tu() { return S.unit === 'F' ? '°F' : '°C'; }
    function num(v, d) { return Number(v).toFixed(d); }
    function dur(ms) { var s = Math.round(ms / 1000), m = Math.floor(s / 60); return m ? m + ' mnt ' + (s % 60) + ' dtk' : s + ' dtk'; }
    function pillHTML(z) { return '<span class="pill" style="--z:var(' + ZN[z].v + ')">' + ZN[z].name + '</span>'; }
    function toast(msg) {
        var d = document.createElement('div'); d.className = 'toast'; d.textContent = msg;
        $('#toasts').appendChild(d);
        setTimeout(function () { d.remove(); }, 5000);
    }
    function confirmAction(title, msg, opts) {
        opts = opts || {};
        var bd = $('#seladaConfirmBackdrop');
        if (!bd) return Promise.resolve(window.confirm(msg || title));
        if ($('#seladaConfirmTitle')) $('#seladaConfirmTitle').textContent = title || '⚠️ Konfirmasi Aksi';
        if ($('#seladaConfirmMsg')) $('#seladaConfirmMsg').textContent = msg || 'Apakah Anda yakin ingin melanjutkan tindakan ini?';
        var okBtn = $('#seladaConfirmOk');
        var cancelBtn = $('#seladaConfirmCancel');
        var closeBtn = $('#seladaConfirmClose');
        if (okBtn) {
            okBtn.textContent = opts.okText || 'Ya, Lanjutkan';
            okBtn.style.background = opts.okColor || '#ef4444';
            okBtn.style.borderColor = opts.okColor || '#ef4444';
        }
        bd.hidden = false;
        return new Promise(function (resolve) {
            var done = function (val) {
                bd.hidden = true;
                if (okBtn) okBtn.removeEventListener('click', onOk);
                if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
                if (closeBtn) closeBtn.removeEventListener('click', onCancel);
                bd.removeEventListener('click', onBd);
                resolve(val);
            };
            var onOk = function () { done(true); };
            var onCancel = function () { done(false); };
            var onBd = function (ev) { if (ev.target === bd) done(false); };
            if (okBtn) okBtn.addEventListener('click', onOk);
            if (cancelBtn) cancelBtn.addEventListener('click', onCancel);
            if (closeBtn) closeBtn.addEventListener('click', onCancel);
            bd.addEventListener('click', onBd);
        });
    }
    function avg(a) { var s = 0; a.forEach(function (v) { s += v; }); return a.length ? s / a.length : 0; }

    /* ================= Data ================= */
    var hist = [], mode = 'live', net = true;
    function last() { return hist[hist.length - 1]; }
    function win(n) { return hist.slice(-n); }

    var ALPH = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
    function pushTime(id) {
        if (typeof id !== 'string' || id.length !== 20) return 0;
        var t = 0;
        for (var i = 0; i < 8; i++) { var k = ALPH.indexOf(id[i]); if (k < 0) return 0; t = t * 64 + k; }
        return t > 1.4e12 ? t : 0;
    }
    function pumpField(o) {
        var v = o.pompa !== undefined ? o.pompa : (o.pump !== undefined ? o.pump : o.relay);
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'boolean') return v;
        if (typeof v === 'number') return v !== 0;
        var t = String(v).trim().toLowerCase();
        if (/^(1|on|true|menyala|hidup|nyala)$/.test(t)) return true;
        if (/^(0|off|false|mati)$/.test(t)) return false;
        return undefined;
    }
    function isDummyOrInvalidSensorRow(o) {
        if (!o || typeof o !== 'object') return true;
        if (o.is_dummy || o.dummy || o.isDummy || o.mock || o.isMock) return true;
        var flds = [o.source, o.mode, o.hasil, o.keterangan, o.status];
        for (var i = 0; i < flds.length; i++) {
            var txt = String(flds[i] || '').toLowerCase();
            if (txt && (txt.indexOf('dummy') >= 0 || txt.indexOf('mock') >= 0 || txt.indexOf('simulasi') >= 0 || txt.indexOf('standby') >= 0)) {
                return true;
            }
        }
        var suhu = Number(o.suhu);
        var udara = Number(o.udara !== undefined ? o.udara : o.kelembapan_udara);
        var tanah = Number(o.tanah !== undefined ? o.tanah : o.kelembapan_tanah);
        if (!isFinite(suhu) || !isFinite(udara) || !isFinite(tanah)) return true;
        if (tanah === 0 && suhu === 0 && udara === 0) return true;
        if (tanah < 0 || tanah > 100 || udara < 0 || udara > 100 || suhu < -20 || suhu > 85) return true;
        return false;
    }
    function norm(o, t) {
        var r = { t: t, suhu: Number(o.suhu), udara: Number(o.kelembapan_udara), tanah: Number(o.kelembapan_tanah) }, p = pumpField(o);
        if (p !== undefined) r.pump = p;
        var fbCam = o.cam_ip || o.camera_ip || o.esp32_cam_ip || o.ip_kamera || o.ip;
        if (typeof fbCam === 'string' && fbCam.trim()) cam.firebaseIp = cleanIp(fbCam);
        return r;
    }
    function parse(j) {
        if (!j || typeof j !== 'object') return [];
        if (typeof j.suhu !== 'undefined') {
            return isDummyOrInvalidSensorRow(j) ? [] : [norm(j, Date.now())];
        }
        return Object.keys(j).sort().filter(function (k) { return j[k] && typeof j[k] === 'object' && !isDummyOrInvalidSensorRow(j[k]); })
            .map(function (k) { return norm(j[k], pushTime(k) || Date.now()); })
            .filter(function (r) { return isFinite(r.tanah) && !isDummyOrInvalidSensorRow(r); });
    }
    var fbQuotaLimitedUntil = 0;
    var wasInLocalFallbackMode = false;
    var lastCloudRecoverySyncAt = 0;
    function isFirebaseQuotaError(status, msg) {
        if (status === 402 || status === 429 || status === 403) return true;
        var m = String(msg || '').toLowerCase();
        return m.indexOf('quota') >= 0 || m.indexOf('limit') >= 0 || m.indexOf('billing') >= 0 ||
            m.indexOf('payment required') >= 0 || m.indexOf('exceeded') >= 0;
    }
    function seedHistFromCapturedIfEmpty() {
        if (hist.length > 0 || !Array.isArray(capturedRows) || !capturedRows.length) return false;
        var asc = capturedRows.slice(0, 60).sort(function (a, b) { return (Number(a.t) || 0) - (Number(b.t) || 0); });
        var seeded = [];
        asc.forEach(function (r) {
            var tanah = Number(r.tanah);
            var suhu = Number(r.suhu);
            var udara = Number(r.udara);
            if (!isFinite(tanah) || !isFinite(suhu) || !isFinite(udara)) return;
            seeded.push({
                t: Number(r.sensor_t || r.t) || Date.now(),
                tanah: tanah,
                suhu: suhu,
                udara: udara,
                pump: r.pump !== undefined ? !!r.pump : (tanah <= S.dry)
            });
        });
        if (seeded.length) {
            merge(seeded);
            return true;
        }
        return false;
    }
    function parseFlexibleTimestampMs(rawVal, fallbackKey) {
        if (typeof rawVal === 'number' && isFinite(rawVal) && rawVal > 0) {
            return rawVal < 1e12 ? rawVal * 1000 : rawVal;
        }
        var s = String(rawVal || '').replace(/\s*WIB\s*$/i, '').trim();
        if (s) {
            if (/^\d{10,13}$/.test(s)) {
                var numVal = Number(s);
                return numVal < 1e12 ? numVal * 1000 : numVal;
            }
            var mIso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/.exec(s);
            if (mIso) {
                var isoStr = mIso[1] + '-' + mIso[2].padStart(2, '0') + '-' + mIso[3].padStart(2, '0') + 'T' +
                    (mIso[4] || '00').padStart(2, '0') + ':' + (mIso[5] || '00').padStart(2, '0') + ':' + (mIso[6] || '00').padStart(2, '0') + '+07:00';
                var pIso = Date.parse(isoStr);
                if (isFinite(pIso)) return pIso;
            }
            var mDmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[,\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/.exec(s);
            if (mDmy) {
                var dmyStr = mDmy[3] + '-' + mDmy[2].padStart(2, '0') + '-' + mDmy[1].padStart(2, '0') + 'T' +
                    (mDmy[4] || '00').padStart(2, '0') + ':' + (mDmy[5] || '00').padStart(2, '0') + ':' + (mDmy[6] || '00').padStart(2, '0') + '+07:00';
                var pDmy = Date.parse(dmyStr);
                if (isFinite(pDmy)) return pDmy;
            }
            var pAny = Date.parse(s);
            if (isFinite(pAny)) return pAny;
        }
        return pushTime(fallbackKey || '') || 0;
    }
    function normalizeTsWibKey(ts) {
        return String(ts || '').replace(/\s*WIB\s*$/i, '').trim();
    }
    async function fetchRows(url, n, signalMs) {
        if (fbQuotaLimitedUntil > Date.now()) {
            var qErr = new Error('Firebase sedang limit kuota (menggunakan cache lokal).');
            qErr.isQuotaLimit = true;
            throw qErr;
        }
        var ctrl = new AbortController();
        var to = setTimeout(function () { ctrl.abort(); }, signalMs || 6000);
        try {
            // Coba 1: Indexed query ringan
            try {
                var res = await fetch(url + '?orderBy=' + encodeURIComponent('"$key"') + '&limitToLast=' + (n || 20), { signal: ctrl.signal, cache: 'no-store' });
                if (isFirebaseQuotaError(res.status)) {
                    fbQuotaLimitedUntil = Date.now() + 180000;
                    var qe1 = new Error('Firebase limit kuota (HTTP ' + res.status + ').');
                    qe1.isQuotaLimit = true;
                    throw qe1;
                }
                if (res.ok) {
                    var parsed = parse(await res.json());
                    if (parsed && parsed.length) return parsed;
                }
            } catch (e1) {
                if (e1 && e1.isQuotaLimit) throw e1;
            }

            // Coba 2: Shallow fetch terbatas (hanya ambil N key terakhir, bukan seluruh DB)
            try {
                var shallowRes = await fetch(url + '?shallow=true', { signal: ctrl.signal, cache: 'no-store' });
                if (isFirebaseQuotaError(shallowRes.status)) {
                    fbQuotaLimitedUntil = Date.now() + 180000;
                    var qe2 = new Error('Firebase limit kuota (HTTP ' + shallowRes.status + ').');
                    qe2.isQuotaLimit = true;
                    throw qe2;
                }
                if (shallowRes.ok) {
                    var keysObj = await shallowRes.json();
                    if (keysObj && typeof keysObj === 'object') {
                        if (typeof keysObj.suhu !== 'undefined') {
                            var singleRes = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
                            if (singleRes.ok) return parse(await singleRes.json());
                        }
                        var keys = Object.keys(keysObj).sort();
                        if (keys.length > 0) {
                            var takeN = Math.min(n || 20, Math.min(keys.length, 200));
                            var recentKeys = keys.slice(-takeN);
                            var baseNodeUrl = url.replace(/\.json(\?.*)?$/i, '');
                            var fetches = recentKeys.map(function (k) {
                                return fetch(baseNodeUrl + '/' + k + '.json', { signal: ctrl.signal, cache: 'no-store' })
                                    .then(function (r) { return r.ok ? r.json() : null; })
                                    .then(function (rec) {
                                        if (rec && typeof rec === 'object') {
                                            return norm(rec, pushTime(k) || Date.now());
                                        }
                                        return null;
                                    })
                                    .catch(function () { return null; });
                            });
                            var items = await Promise.all(fetches);
                            var validItems = items.filter(function (it) { return it !== null && isFinite(it.tanah); });
                            if (validItems.length > 0) return validItems;
                        }
                    }
                }
            } catch (e2) {
                if (e2 && e2.isQuotaLimit) throw e2;
            }

            // Coba 3: Plain fetch hanya jika bukan mode realtime 1-titik (hemat kuota)
            if ((n || 20) <= 5) {
                throw new Error('Titik sensor realtime belum tersedia di Firebase.');
            }
            var plainRes = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
            if (isFirebaseQuotaError(plainRes.status)) {
                fbQuotaLimitedUntil = Date.now() + 180000;
                var qe3 = new Error('Firebase limit kuota (HTTP ' + plainRes.status + ').');
                qe3.isQuotaLimit = true;
                throw qe3;
            }
            if (!plainRes.ok) throw new Error('HTTP ' + plainRes.status);
            return parse(await plainRes.json());
        } finally { clearTimeout(to); }
    }

    /* ================= Data Permanen Cloud (Firebase, maks. 3000) ================= */
    var CAP_KEY = 'selada_permanen_cloud_v1';
    var MAX_CAP = 3000;
    var capturedRows = [];
    var cloudPage = 1;
    var CLOUD_PAGE_SIZE = 10;

    function permanentBaseUrl() {
        var u = (S.firebase || DEF.firebase || '').trim();
        if (!u) return 'https://smart-farming-selada-default-rtdb.asia-southeast1.firebasedatabase.app/kelompok6_permanen';
        return u.replace(/\/[^\/?#]+\.json(\?.*)?$/i, '/kelompok6_permanen').replace(/\.json(\?.*)?$/i, '');
    }

    function saveCapturedLocal() {
        try { localStorage.setItem(CAP_KEY, JSON.stringify(capturedRows.slice(0, MAX_CAP))); } catch (e) { }
    }

    function loadCapturedLocal() {
        try {
            var raw = localStorage.getItem(CAP_KEY);
            if (raw) {
                var arr = JSON.parse(raw);
                if (Array.isArray(arr)) {
                    if (!localStorage.getItem('selada_cleaned_dummy_dec257_v1')) {
                        var dummyDates = { '2026-12-02': 1, '2026-12-03': 1, '2026-12-04': 1, '2026-12-05': 1, '2026-12-07': 1 };
                        arr = arr.filter(function (r) {
                            var dk = String((r && (r.ts || r.sensor_ts)) || '').slice(0, 10);
                            return !(dummyDates[dk] && r && r.source === 'rapikan');
                        });
                        localStorage.setItem(CAP_KEY, JSON.stringify(arr.slice(0, MAX_CAP)));
                        localStorage.setItem('selada_cleaned_dummy_dec257_v1', '1');
                    }
                    return arr;
                }
            }
            localStorage.setItem('selada_cleaned_dummy_dec257_v1', '1');
        } catch (e) { }
        return [];
    }

    function isRealSensorRecord(r) {
        if (!r || typeof r !== 'object') return false;
        if (r.isReal === false) return false;
        var src = String(r.source || '').toLowerCase();
        if (src === 'rapikan' || src === 'sim_dec' || src === 'dummy') return false;
        var md = String(r.mode || '').toLowerCase();
        var kt = String(r.keterangan || '').toLowerCase();
        if (md.indexOf('rapikan') >= 0 || md.indexOf('simulasi') >= 0 || kt.indexOf('rapikan data alami') >= 0 || kt.indexOf('simulasi otomatis') >= 0) {
            return false;
        }
        return true;
    }

    function enrichCapturedRow(r, fallbackKey) {
        if (!r || typeof r !== 'object') return null;
        var normObj = Object.assign({}, r);
        if (normObj.suhu === undefined) normObj.suhu = normObj['Suhu Udara (°C)'] !== undefined ? normObj['Suhu Udara (°C)'] : (normObj['Suhu Udara (Â°C)'] !== undefined ? normObj['Suhu Udara (Â°C)'] : (normObj.temperature !== undefined ? normObj.temperature : normObj.temp));
        if (normObj.udara === undefined && normObj.kelembapan_udara === undefined) normObj.udara = normObj['Kelembapan Udara (%)'] !== undefined ? normObj['Kelembapan Udara (%)'] : (normObj.humidity !== undefined ? normObj.humidity : normObj.rh);
        if (normObj.tanah === undefined && normObj.kelembapan_tanah === undefined) normObj.tanah = normObj['Kelembapan Tanah (%)'] !== undefined ? normObj['Kelembapan Tanah (%)'] : (normObj.soil !== undefined ? normObj.soil : (normObj.soil_moisture !== undefined ? normObj.soil_moisture : normObj.moisture));
        if (isDummyOrInvalidSensorRow(normObj)) return null;
        var isRealFlag = isRealSensorRecord(normObj);
        var srcTag = normObj.source ? String(normObj.source) : (isRealFlag ? 'sensor' : 'rapikan');
        var tanah = Number(normObj.tanah !== undefined ? normObj.tanah : normObj.kelembapan_tanah);
        if (!isFinite(tanah)) return null;
        var suhu = Number(normObj.suhu);
        var udara = Number(normObj.udara !== undefined ? normObj.udara : normObj.kelembapan_udara);
        var tMs = Number(normObj.t) || parseFlexibleTimestampMs(normObj.ts || normObj.timestamp || normObj.waktu || normObj.sensor_ts, fallbackKey) || Date.now();
        var tsStr = normalizeTsWibKey(normObj.ts || fmtTimestamp(tMs));
        var stMs = Number(normObj.sensor_t) || tMs;
        var stStr = normalizeTsWibKey(normObj.sensor_ts || fmtTimestamp(stMs));
        var calcH = calcHst(tMs);
        var rawHst = Number(normObj.hst);
        var hstVal = (rawHst > 0 && !(rawHst <= 10 && calcH >= 11)) ? rawHst : calcH;
        var stg = stageForHst(hstVal);
        var rawMat = Number(normObj.maturity);
        var matVal = (rawMat > 0 && !(rawMat < stg.pct && hstVal >= 11)) ? rawMat : stg.pct;
        var rawLstm = normObj.lstm ? String(normObj.lstm) : '';
        var lstmStr = (rawLstm && rawLstm.toLowerCase().indexOf('benih') !== 0) ? rawLstm : (stg.name + ' (' + hstVal + ' HST · ' + matVal + '%)');
        var rawPump = normObj.pompa !== undefined ? normObj.pompa : (normObj.pump !== undefined ? normObj.pump : (normObj.relay !== undefined ? normObj.relay : (normObj.status_pompa !== undefined ? normObj.status_pompa : normObj['Status Pompa'])));
        var isPump = rawPump !== undefined ? (typeof rawPump === 'boolean' ? rawPump : /^(1|on|true|menyala|hidup|nyala)$/i.test(String(rawPump).trim())) : (String(normObj.pumpLabel || '').toLowerCase() === 'menyala' || tanah <= S.dry);
        return {
            id: String(normObj.id || fallbackKey || ('cap_' + tMs)),
            fbKey: String(normObj.fbKey || fallbackKey || normObj.id || ''),
            t: tMs,
            ts: tsStr,
            sensor_t: stMs,
            sensor_ts: stStr,
            hasil: normObj.hasil || 'Berhasil',
            keterangan: normObj.keterangan || '',
            data_baru: normObj.data_baru !== undefined ? Number(normObj.data_baru) : 0,
            tanah: tanah,
            suhu: isFinite(suhu) ? suhu : 0,
            udara: isFinite(udara) ? udara : 0,
            kondisi: normObj.kondisi || ZN[zone(tanah)].name,
            pump: isPump,
            pumpLabel: normObj.pumpLabel || (isPump ? 'Menyala' : 'Mati'),
            hst: hstVal,
            maturity: matVal,
            lstm: lstmStr,
            cnn: normObj.cnn || '—',
            mode: normObj.mode || 'Firebase Cloud',
            isReal: isRealFlag,
            source: srcTag,
            editedBy: normObj.editedBy || undefined,
            editedAt: normObj.editedAt || undefined,
            pendingCloudSync: normObj.pendingCloudSync ? true : undefined
        };
    }

    function normalizeCapturedMap(obj) {
        if (!obj || typeof obj !== 'object') return [];
        var list = [];
        Object.keys(obj).forEach(function (k) {
            var item = enrichCapturedRow(obj[k], k);
            if (item) list.push(item);
        });
        list.sort(function (a, b) { return b.t - a.t; });
        return list.slice(0, MAX_CAP);
    }

    /* ================= Auto-Backup & Pemulihan Otomatis ================= */
    var BK_MIRROR_KEY = 'selada-backup-mirror-v1';
    var BK_DB_NAME = 'selada_backup_db';
    var bkTimer = 0, lastCloudBkAt = 0, lastBkAt = 0;

    function backupCloudUrl() {
        var u = (S.firebase || DEF.firebase || '').trim();
        if (!u) return 'https://smart-farming-selada-default-rtdb.asia-southeast1.firebasedatabase.app/kelompok6_backup.json';
        var base = u.replace(/\/[^\/?#]+\.json(\?.*)?$/i, '/kelompok6_backup.json');
        if (!/\.json(\?.*)?$/i.test(base)) base = base.replace(/\/+$/, '') + '/kelompok6_backup.json';
        return base;
    }
    function safeJsonGet(key) {
        try { var r = localStorage.getItem(key); return r ? JSON.parse(r) : null; } catch (e) { return null; }
    }
    function safeJsonSet(key, val) {
        try { if (val !== null && val !== undefined) localStorage.setItem(key, JSON.stringify(val)); } catch (e) { }
    }
    function openBackupIdb() {
        return new Promise(function (resolve) {
            if (!window.indexedDB) { resolve(null); return; }
            try {
                var req = indexedDB.open(BK_DB_NAME, 1);
                req.onupgradeneeded = function (ev) {
                    var db = ev.target.result;
                    if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots');
                };
                req.onsuccess = function () { resolve(req.result); };
                req.onerror = function () { resolve(null); };
            } catch (e) { resolve(null); }
        });
    }
    async function writeBackupIdb(payload) {
        var db = await openBackupIdb();
        if (!db) return false;
        return new Promise(function (resolve) {
            try {
                var tx = db.transaction('snapshots', 'readwrite');
                tx.objectStore('snapshots').put(payload, 'latest');
                tx.oncomplete = function () { db.close(); resolve(true); };
                tx.onerror = function () { db.close(); resolve(false); };
            } catch (e) { try { db.close(); } catch (e2) { } resolve(false); }
        });
    }
    async function readBackupIdb() {
        var db = await openBackupIdb();
        if (!db) return null;
        return new Promise(function (resolve) {
            try {
                var tx = db.transaction('snapshots', 'readonly');
                var req = tx.objectStore('snapshots').get('latest');
                req.onsuccess = function () { db.close(); resolve(req.result || null); };
                req.onerror = function () { db.close(); resolve(null); };
            } catch (e) { try { db.close(); } catch (e2) { } resolve(null); }
        });
    }
    function collectBackupPayload() {
        var storedPhotos = safeJsonGet('selada_cnn_stored_photos_v1');
        if (Array.isArray(storedPhotos)) {
            storedPhotos = storedPhotos.map(function (p) {
                var cp = Object.assign({}, p);
                if (cp.thumb && cp.thumb.length > 25000) cp.thumb = '';
                return cp;
            });
        }
        return {
            version: 2,
            savedAt: Date.now(),
            settings: clone(S),
            capturedRows: capturedRows.slice(0, MAX_CAP),
            deletedCapIds: safeJsonGet('selada_deleted_cap_ids') || [],
            lastCnn: window.SeladaLastCNN || safeJsonGet('selada_last_cnn'),
            cnnUploadedRows: safeJsonGet('selada_cnn_uploaded_table_v1') || [],
            cnnCompPredRows: safeJsonGet('selada_cnn_comp_pred_v1') || [],
            cnnStoredPhotos: storedPhotos || [],
            lstmCardImages: safeJsonGet('selada_lstm_card_images'),
            lstmCardWidths: safeJsonGet('selada_lstm_card_widths'),
            lstmTimeline: safeJsonGet('selada_lstm_cnn_timeline_v2') || safeJsonGet('selada_lstm_cnn_timeline_v1'),
            cnnLogs: safeJsonGet('selada_cnn_posneg_log_v1'),
            histTail: hist.slice(-120)
        };
    }
    function downloadTextFile(content, filename, mime) {
        var blob = new Blob([content], { type: mime || 'application/octet-stream' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 3500);
    }
    function buildClientPythonBackup(payload) {
        var jsonStr = JSON.stringify(payload || {}, null, 2);
        var nowStr = new Date().toISOString();
        return [
            '"""Backup Data Smart Farming Selada Keriting (Kelompok 6)',
            'Dibuat pada: ' + nowStr,
            'Jalankan: python <nama_file>.py   untuk memulihkan ke backend/cache/',
            '"""',
            'import json',
            'import os',
            '',
            'BACKUP_JSON = ' + JSON.stringify(jsonStr),
            'BACKUP_DATA = json.loads(BACKUP_JSON)',
            '',
            'def restore_backup(target_cache_dir=None):',
            '    if target_cache_dir is None:',
            '        here = os.path.dirname(os.path.abspath(__file__))',
            '        cand1 = os.path.join(here, "backend", "cache")',
            '        cand2 = os.path.join(here, "cache")',
            '        target_cache_dir = cand1 if os.path.isdir(os.path.dirname(cand1)) else cand2',
            '    os.makedirs(target_cache_dir, exist_ok=True)',
            '    with open(os.path.join(target_cache_dir, "web_backup_latest.json"), "w", encoding="utf-8") as f:',
            '        json.dump(BACKUP_DATA, f, ensure_ascii=False, indent=2)',
            '    rows = BACKUP_DATA.get("capturedRows") or []',
            '    with open(os.path.join(target_cache_dir, "captured_permanen.json"), "w", encoding="utf-8") as f:',
            '        json.dump(rows, f, ensure_ascii=False, indent=2)',
            '    print(f"Pemulihan selesai: {len(rows)} data permanen dipulihkan ke {target_cache_dir}")',
            '    return target_cache_dir',
            '',
            'if __name__ == "__main__":',
            '    restore_backup()',
            ''
        ].join('\n');
    }
    async function exportBackupJsonManual() {
        await runAutoBackup('manual');
        var payload = collectBackupPayload();
        var fname = 'selada_backup_' + new Date().toISOString().slice(0, 10) + '.json';
        downloadTextFile(JSON.stringify(payload, null, 2), fname, 'application/json');
        toast('Backup JSON berhasil disimpan & diunduh: ' + fname);
    }
    async function exportBackupPythonManual() {
        await runAutoBackup('manual_py');
        var payload = collectBackupPayload();
        var fname = 'selada_backup_' + new Date().toISOString().slice(0, 10) + '.py';
        var pyText = null;
        try {
            var res = await fetch(camApiBase() + '/api/backup/export-py', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backup: payload }),
                cache: 'no-store'
            });
            if (res.ok) pyText = await res.text();
        } catch (e) { }
        if (!pyText) pyText = buildClientPythonBackup(payload);
        downloadTextFile(pyText, fname, 'text/x-python;charset=utf-8');
        toast('Backup Python (.py) berhasil disimpan & diunduh: ' + fname);
    }
    function updateBackupStatusUI(ts, count, extra) {
        var el = $('#backupStatusMsg');
        if (!el) return;
        var tStr = ts ? fmtT(ts) : '—';
        el.className = 'msg good';
        el.textContent = 'Backup otomatis aktif · Terakhir: ' + tStr + ' (' + count + ' data permanen' + (extra ? ', ' + extra : '') + ').';
    }
    function isAutoBackupReason(reason) {
        var r = String(reason || 'auto').toLowerCase();
        return r === 'sensor' || r === 'auto' || r === 'auto_10m' || r === 'hidden' || r === 'pagehide';
    }
    async function runAutoBackup(reason) {
        if (!autoSync.enabled && isAutoBackupReason(reason)) return;
        var payload = collectBackupPayload();
        lastBkAt = payload.savedAt;
        try { safeJsonSet(BK_MIRROR_KEY, payload); } catch (e) { }
        writeBackupIdb(payload);

        // Backup hanya ke browser lokal (IndexedDB / localStorage) tanpa membebani Firebase Cloud JSON
        updateBackupStatusUI(payload.savedAt, payload.capturedRows.length);
    }
    function scheduleAutoBackup(reason, immediate) {
        if (!autoSync.enabled && isAutoBackupReason(reason)) {
            clearTimeout(bkTimer);
            return;
        }
        if (immediate) {
            clearTimeout(bkTimer);
            runAutoBackup(reason);
            return;
        }
        clearTimeout(bkTimer);
        bkTimer = setTimeout(function () { runAutoBackup(reason); }, reason === 'sensor' ? 1200 : 350);
    }
    function applyRestoredBackup(bk, forceOverwrite) {
        if (!bk || typeof bk !== 'object') return false;
        var changed = false;

        // 1. Pulihkan pengaturan bila hilang/kosong atau diminta overwrite
        if (bk.settings && typeof bk.settings === 'object') {
            var hasPrimarySettings = false;
            try { hasPrimarySettings = !!localStorage.getItem(KEY); } catch (e) { }
            if (!hasPrimarySettings || forceOverwrite) {
                Object.keys(bk.settings).forEach(function (k) {
                    if (k === 'rules') Object.keys(bk.settings.rules || {}).forEach(function (r) { S.rules[r] = Object.assign({}, S.rules[r] || {}, bk.settings.rules[r]); });
                    else S[k] = bk.settings[k];
                });
                if (!S.reportEmail2) S.reportEmail2 = DEF.reportEmail2;
                if (!S.reportEmail3) S.reportEmail3 = DEF.reportEmail3;
                try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { }
                changed = true;
            }
        }

        // 2. Pulihkan data tabel permanen HANYA jika saat ini kosong (Firebase RTDB adalah Single Source of Truth)
        if (Array.isArray(bk.capturedRows) && bk.capturedRows.length && capturedRows.length === 0) {
            var delSet = {};
            try { JSON.parse(localStorage.getItem('selada_deleted_cap_ids') || '[]').forEach(function (dk) { delSet[dk] = true; }); } catch (e) { }
            var map = {};
            capturedRows.forEach(function (r) {
                var e = enrichCapturedRow(r);
                if (e && !delSet[e.id]) map[e.ts || e.id] = e;
            });
            var beforeN = Object.keys(map).length;
            bk.capturedRows.forEach(function (r) {
                var e = enrichCapturedRow(r);
                if (!e || delSet[e.id] || delSet[e.fbKey]) return;
                var k = e.ts || e.fbKey || e.id;
                if (k && !map[k]) map[k] = e;
            });
            var merged = Object.keys(map).map(function (k) { return map[k]; });
            merged.sort(function (a, b) { return (Number(b.t) || 0) - (Number(a.t) || 0); });
            if (merged.length > beforeN || forceOverwrite) {
                capturedRows = merged.slice(0, MAX_CAP);
                saveCapturedLocal();
                changed = true;
            }
        }

        // 3. Pulihkan analisis CNN terakhir, tabel CNN, kartu LSTM, dan timeline 4 hari jika hilang/rusak (termasuk di web hosting baru)
        if (Array.isArray(bk.deletedCapIds) && (!safeJsonGet('selada_deleted_cap_ids') || forceOverwrite)) {
            safeJsonSet('selada_deleted_cap_ids', bk.deletedCapIds);
            changed = true;
        }
        if (bk.lastCnn && (!safeJsonGet('selada_last_cnn') || forceOverwrite)) {
            safeJsonSet('selada_last_cnn', bk.lastCnn);
            window.SeladaLastCNN = bk.lastCnn;
            changed = true;
        }
        if (Array.isArray(bk.cnnUploadedRows) && (!safeJsonGet('selada_cnn_uploaded_table_v1') || forceOverwrite)) {
            safeJsonSet('selada_cnn_uploaded_table_v1', bk.cnnUploadedRows);
            changed = true;
        }
        if (Array.isArray(bk.cnnCompPredRows) && (!safeJsonGet('selada_cnn_comp_pred_v1') || forceOverwrite)) {
            safeJsonSet('selada_cnn_comp_pred_v1', bk.cnnCompPredRows);
            changed = true;
        }
        if (Array.isArray(bk.cnnStoredPhotos) && (!safeJsonGet('selada_cnn_stored_photos_v1') || forceOverwrite)) {
            safeJsonSet('selada_cnn_stored_photos_v1', bk.cnnStoredPhotos);
            changed = true;
        }
        if (bk.lstmCardImages && (!safeJsonGet('selada_lstm_card_images') || forceOverwrite)) {
            safeJsonSet('selada_lstm_card_images', bk.lstmCardImages);
            changed = true;
        }
        if (bk.lstmCardWidths && (!safeJsonGet('selada_lstm_card_widths') || forceOverwrite)) {
            safeJsonSet('selada_lstm_card_widths', bk.lstmCardWidths);
            changed = true;
        }
        if (bk.lstmTimeline && (!safeJsonGet('selada_lstm_cnn_timeline_v2') || forceOverwrite)) {
            safeJsonSet('selada_lstm_cnn_timeline_v2', bk.lstmTimeline);
            safeJsonSet('selada_lstm_cnn_timeline_v1', bk.lstmTimeline);
            changed = true;
        }
        if (Array.isArray(bk.cnnLogs) && (!safeJsonGet('selada_cnn_posneg_log_v1') || forceOverwrite)) {
            safeJsonSet('selada_cnn_posneg_log_v1', bk.cnnLogs);
            changed = true;
        }
        if (Array.isArray(bk.histTail) && bk.histTail.length && hist.length === 0) {
            merge(bk.histTail);
            changed = true;
        }
        if (changed) {
            Object.keys(EXT).forEach(function (k) {
                if (EXT[k] && EXT[k].enter && page === k) { try { EXT[k].enter(); } catch (e) { } }
                else if (EXT[k] && EXT[k].render) { try { EXT[k].render(); } catch (e) { } }
            });
            renderAll();
        }
        return changed;
    }
    async function autoRestoreIfDamaged(forceOverwrite) {
        var candidates = [];
        var mirror = safeJsonGet(BK_MIRROR_KEY);
        if (mirror) candidates.push(mirror);
        try {
            var idbBk = await readBackupIdb();
            if (idbBk) candidates.push(idbBk);
        } catch (e) { }
        try {
            var bRes = await fetch(camApiBase() + '/api/backup', { cache: 'no-store' });
            if (bRes.ok) {
                var bj = await bRes.json();
                if (bj && bj.backup) candidates.push(bj.backup);
            }
        } catch (e) { }
        try {
            var fbRes = await fetch(backupCloudUrl(), { cache: 'no-store' });
            if (fbRes.ok) {
                var fj = await fbRes.json();
                if (fj && typeof fj === 'object') candidates.push(fj);
            }
        } catch (e) { }

        if (!candidates.length) return false;
        candidates.sort(function (a, b) {
            var scoreA = ((a.capturedRows && a.capturedRows.length) || 0) * 10 + (a.lastCnn ? 5 : 0) + (a.lstmTimeline ? 5 : 0);
            var scoreB = ((b.capturedRows && b.capturedRows.length) || 0) * 10 + (b.lastCnn ? 5 : 0) + (b.lstmTimeline ? 5 : 0);
            if (scoreB !== scoreA) return scoreB - scoreA;
            return (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0);
        });
        var restoredAny = false;
        candidates.forEach(function (c, idx) {
            if (applyRestoredBackup(c, forceOverwrite && idx === 0)) restoredAny = true;
        });
        if (restoredAny) {
            updateBackupStatusUI(candidates[0].savedAt || Date.now(), capturedRows.length, 'dipulihkan');
        }
        return restoredAny;
    }

    var AUTO_CAP_AT_KEY = 'selada_last_autocap_at';
    var AUTO_SYNC_ENABLED_KEY = 'selada_auto_sync_enabled_v1';
    var AUTO_CAP_INTERVAL_MS = 10 * 60 * 1000; // 600.000 ms (600 detik = 10 menit)
    var AUTO_CAP_MIN_GAP_MS = 570 * 1000;      // 570 detik toleransi cegah duplikasi antar tab/hybrid
    var lastHighlightedRowId = '';
    var pendingCloudScrollBottom = false;
    var lastRenderedCloudSig = '';

    function loadAutoSyncLocal() {
        try {
            var v = localStorage.getItem(AUTO_SYNC_ENABLED_KEY);
            if (v === '0' || v === 'false') return false;
            if (v === '1' || v === 'true') return true;
        } catch (e) { }
        return S.autoSync === true;
    }

    function saveAutoSyncLocal(flag) {
        S.autoSync = !!flag;
        try { localStorage.setItem(AUTO_SYNC_ENABLED_KEY, flag ? '1' : '0'); } catch (e) { }
        try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { }
    }

    var autoSync = {
        enabled: loadAutoSyncLocal(),
        intervalMs: AUTO_CAP_INTERVAL_MS,
        lastSyncAt: 0,
        nextSyncAt: 0,
        busy: false,
        started: false,
        status: loadAutoSyncLocal() ? 'ok' : 'paused',
        statusText: loadAutoSyncLocal() ? 'Auto-Sync 10 Menit Aktif' : 'Auto-Sync Dijeda (OFF)',
        errorMsg: '',
        retriedOnce: false,
        tickTimer: 0,
        passiveTick: 0
    };

    function fmtCountdownMmSs(ms) {
        var totalSec = Math.max(0, Math.min(600, Math.ceil(ms / 1000)));
        var mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
        var ss = String(totalSec % 60).padStart(2, '0');
        return mm + ':' + ss;
    }

    function applyToggleButtonState(btnId, badgeId, enabled) {
        var btn = $(btnId);
        var badge = $(badgeId);
        if (btn) {
            btn.classList.toggle('is-on', !!enabled);
            btn.classList.toggle('is-off', !enabled);
            btn.setAttribute('aria-checked', String(!!enabled));
        }
        if (badge) {
            badge.textContent = enabled ? 'AUTO-SYNC: ON' : 'AUTO-SYNC: OFF';
        }
    }

    function updateAutoSyncStatusUI() {
        var now = Date.now();
        var enabled = !!autoSync.enabled;
        var lastTxt = autoSync.lastSyncAt > 0 ? (fmtTimestamp(autoSync.lastSyncAt) + ' WIB') : 'Belum ada';
        var remMs = autoSync.nextSyncAt > 0 ? Math.max(0, autoSync.nextSyncAt - now) : AUTO_CAP_INTERVAL_MS;
        var countTxt = !enabled ? 'OFF' : (autoSync.busy ? '00:00' : fmtCountdownMmSs(remMs));
        var stateAttr = !enabled ? 'paused' : (autoSync.busy ? 'syncing' : (autoSync.status === 'error' ? 'error' : 'ok'));
        var stateLabel = autoSync.busy
            ? 'Mengambil data asli Firebase…'
            : (!enabled ? 'Auto-Sync Dijeda (OFF)' : (autoSync.statusText || 'Auto-Sync 10 Menit Aktif'));

        applyToggleButtonState('#btnHeaderAutoSyncToggle', '#headerAutoSyncBadge', enabled);
        applyToggleButtonState('#btnCloudAutoSyncToggle', '#cloudAutoSyncBadge', enabled);
        applyToggleButtonState('#btnHistAutoSyncToggle', '#histAutoSyncBadge', enabled);

        // Dashboard indicator
        var pill = $('#cloudSyncStatusPill');
        var stTxt = $('#cloudSyncStatusText');
        var lsTxt = $('#cloudLastSyncText');
        var cdTxt = $('#cloudNextCountdown');
        var btnMain = $('#btnCapturePermanent');
        var btnMainLbl = $('#btnCapturePermanentText');
        if (pill) {
            pill.setAttribute('data-state', stateAttr);
            pill.title = !enabled
                ? 'Auto-Sync 10 Menit sedang OFF (mencegah pengambilan data dummy saat offline/pengujian)'
                : (autoSync.errorMsg || 'Sinkronisasi otomatis setiap 10 menit (600 detik)');
        }
        if (stTxt) stTxt.textContent = stateLabel;
        if (lsTxt) lsTxt.textContent = lastTxt;
        if (cdTxt) cdTxt.textContent = countTxt;
        if (btnMain) btnMain.disabled = autoSync.busy;
        if (btnMainLbl) btnMainLbl.textContent = autoSync.busy ? 'Mengambil…' : 'Ambil Sekarang';

        // History indicator
        var hPill = $('#histSyncStatusPill');
        var hStTxt = $('#histSyncStatusText');
        var hLsTxt = $('#histLastSyncText');
        var hCdTxt = $('#histNextCountdown');
        var hBtn = $('#histCaptureNowBtn');
        var hBtnLbl = $('#histCaptureNowText');
        if (hPill) {
            hPill.setAttribute('data-state', stateAttr);
            hPill.title = pill ? pill.title : '';
        }
        if (hStTxt) hStTxt.textContent = stateLabel;
        if (hLsTxt) hLsTxt.textContent = lastTxt;
        if (hCdTxt) hCdTxt.textContent = countTxt;
        if (hBtn) hBtn.disabled = autoSync.busy;
        if (hBtnLbl) hBtnLbl.textContent = autoSync.busy ? 'Mengambil…' : 'Ambil Sekarang';
    }

    function stopAutoCaptureScheduler() {
        if (autoSync.tickTimer) {
            clearInterval(autoSync.tickTimer);
            autoSync.tickTimer = 0;
        }
        autoSync.started = false;
        autoSync.nextSyncAt = 0;
        autoSync.retriedOnce = false;
        updateAutoSyncStatusUI();
    }

    async function syncStatusFromBackend() {
        var localHasExplicit = false;
        try {
            var rawLocal = localStorage.getItem(AUTO_SYNC_ENABLED_KEY);
            localHasExplicit = (rawLocal === '0' || rawLocal === '1' || rawLocal === 'true' || rawLocal === 'false');
        } catch (e) { }
        try {
            var res = await fetch(camApiBase() + '/api/sync-status', { cache: 'no-store' });
            if (!res.ok) return autoSync.enabled;
            var j = await res.json();
            if (j && typeof j.enabled === 'boolean') {
                if (j.persisted) {
                    autoSync.enabled = j.enabled;
                    saveAutoSyncLocal(j.enabled);
                } else if (localHasExplicit && autoSync.enabled !== j.enabled) {
                    await fetch(camApiBase() + '/api/sync-status', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ enabled: !!autoSync.enabled }),
                        cache: 'no-store'
                    });
                } else {
                    autoSync.enabled = j.enabled;
                    saveAutoSyncLocal(j.enabled);
                }
            }
        } catch (e) { }
        if (!autoSync.enabled) {
            autoSync.status = 'paused';
            autoSync.statusText = 'Auto-Sync Dijeda (OFF)';
        } else if (autoSync.status === 'paused') {
            autoSync.status = 'ok';
            autoSync.statusText = 'Auto-Sync 10 Menit Aktif';
        }
        updateAutoSyncStatusUI();
        return autoSync.enabled;
    }

    async function setAutoSyncEnabled(nextState, opts) {
        opts = opts || {};
        var flag = !!nextState;
        autoSync.enabled = flag;
        saveAutoSyncLocal(flag);

        if (!flag) {
            autoSync.status = 'paused';
            autoSync.statusText = 'Auto-Sync Dijeda (OFF)';
            autoSync.errorMsg = '';
            stopAutoCaptureScheduler();
            // Hentikan timer polling foto berkala / retry kamera otomatis saat Auto-Sync OFF
            if (cam.run && cam.mode !== 'stream') {
                camStop(true, false);
                camSetAutoStatus('idle', 'Auto-Sync OFF — polling kamera berkala dihentikan.');
            }
        } else {
            autoSync.status = 'ok';
            autoSync.statusText = 'Auto-Sync 10 Menit Aktif';
            autoSync.errorMsg = '';
            startAutoCaptureScheduler(true);
        }
        updateAutoSyncStatusUI();

        if (!opts.skipServer) {
            try {
                await fetch(camApiBase() + '/api/sync-status', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: flag }),
                    cache: 'no-store'
                });
            } catch (e) { }
        }
        if (!opts.silent) {
            toast(flag
                ? 'Auto-Sync 10 Menit diaktifkan (ON). Siklus sinkronisasi dimulai ulang.'
                : 'Auto-Sync 10 Menit dimatikan (OFF). Tidak ada pengambilan/penyimpanan otomatis.');
        }
        return flag;
    }

    function deletedCapSet() {
        var delSet = {};
        try {
            JSON.parse(localStorage.getItem('selada_deleted_cap_ids') || '[]').forEach(function (dk) { delSet[dk] = true; });
        } catch (e) { }
        return delSet;
    }

    function currentCnnLabel() {
        try {
            var c = window.SeladaLastCNN || JSON.parse(localStorage.getItem('selada_last_cnn') || 'null');
            if (c) {
                return c.isLettuce === false
                    ? 'Ditolak (Bukan Selada)'
                    : ((c.stageName || 'Selada Keriting') + ' (' + (c.maturityPct || 0) + '%)');
            }
        } catch (e) { }
        return '—';
    }

    async function fetchRowsWithRetry(url, n, signalMs, retries) {
        var maxTry = Math.max(1, (retries || 0) + 1);
        var lastErr = null;
        for (var i = 0; i < maxTry; i++) {
            try {
                var rows = await fetchRows(url, n, signalMs || 8000);
                if (rows && rows.length) return rows;
                lastErr = new Error('Belum ada data sensor di Firebase.');
            } catch (err) {
                lastErr = err;
            }
            if (i + 1 < maxTry) {
                await new Promise(function (r) { setTimeout(r, 700 * (i + 1)); });
            }
        }
        throw (lastErr || new Error('Gagal membaca Firebase.'));
    }

    var FRIEND_SYNC_DONE_KEY = 'selada_friend_sync_2026_12_11_done_v1';
    var TARGET_FRIEND_DATE = '2026-12-11';

    function firebaseRtdbRoot() {
        var u = (S.firebase || DEF.firebase || '').trim();
        var m = /^(https?:\/\/[^\/?#]+)/i.exec(u);
        return m ? m[1] : 'https://smart-farming-selada-default-rtdb.asia-southeast1.firebasedatabase.app';
    }

    function mapFriendRowToV3(raw, key, targetDateKey) {
        if (!raw || typeof raw !== 'object') return null;
        var normObj = Object.assign({}, raw);
        if (normObj.suhu === undefined) normObj.suhu = normObj['Suhu Udara (°C)'] !== undefined ? normObj['Suhu Udara (°C)'] : (normObj['Suhu Udara (Â°C)'] !== undefined ? normObj['Suhu Udara (Â°C)'] : (normObj.temperature !== undefined ? normObj.temperature : (normObj.temp !== undefined ? normObj.temp : normObj.suhu_udara)));
        if (normObj.udara === undefined && normObj.kelembapan_udara === undefined) normObj.udara = normObj['Kelembapan Udara (%)'] !== undefined ? normObj['Kelembapan Udara (%)'] : (normObj.humidity !== undefined ? normObj.humidity : normObj.rh);
        if (normObj.tanah === undefined && normObj.kelembapan_tanah === undefined) normObj.tanah = normObj['Kelembapan Tanah (%)'] !== undefined ? normObj['Kelembapan Tanah (%)'] : (normObj.soil !== undefined ? normObj.soil : (normObj.soil_moisture !== undefined ? normObj.soil_moisture : normObj.moisture));
        if (isDummyOrInvalidSensorRow(normObj)) return null;

        var rawTs = normObj.ts || normObj.timestamp || normObj.waktu || normObj.tanggal || normObj.date || normObj.time || normObj.sensor_ts || normObj.created_at || normObj.t;
        var tMs = parseFlexibleTimestampMs(rawTs, key);
        if (!tMs || !isFinite(tMs)) return null;
        var tsStr = normalizeTsWibKey(fmtTimestamp(tMs));
        var rowDk = tsStr.slice(0, 10);

        if (targetDateKey) {
            var rawStr = String(rawTs || '');
            var altDmy = targetDateKey.slice(8, 10) + '/' + targetDateKey.slice(5, 7) + '/' + targetDateKey.slice(0, 4);
            var matchesTarget = (rowDk === targetDateKey) || (rawStr.indexOf(targetDateKey) >= 0) || (rawStr.indexOf(altDmy) >= 0);
            if (!matchesTarget) return null;
        }

        var tanah = Number(normObj.tanah !== undefined ? normObj.tanah : normObj.kelembapan_tanah);
        var suhu = Number(normObj.suhu);
        var udara = Number(normObj.udara !== undefined ? normObj.udara : normObj.kelembapan_udara);
        if (!isFinite(tanah) || !isFinite(suhu) || !isFinite(udara)) return null;

        var rawPump = normObj.pompa !== undefined ? normObj.pompa : (normObj.pump !== undefined ? normObj.pump : (normObj.relay !== undefined ? normObj.relay : (normObj.status_pompa !== undefined ? normObj.status_pompa : normObj['Status Pompa'])));
        var isPump = rawPump !== undefined
            ? (typeof rawPump === 'boolean' ? rawPump : /^(1|on|true|menyala|hidup|nyala)$/i.test(String(rawPump).trim()))
            : (tanah <= S.dry);

        var hstVal = calcHst(tMs);
        var stg = stageForHst(hstVal);
        var z = zone(tanah);
        var recId = 'cap_' + tsStr.replace(/[-: ]/g, '').replace(/(\d{8})(\d{6})/, '$1_$2');
        return {
            id: recId,
            fbKey: recId,
            t: tMs,
            ts: tsStr,
            sensor_t: tMs,
            sensor_ts: tsStr,
            hasil: 'Berhasil',
            keterangan: 'Sinkronisasi Data Hari Ini (Node Teman -> Web v3)',
            data_baru: 1,
            tanah: Number(tanah.toFixed(1)),
            suhu: Number(suhu.toFixed(1)),
            udara: Number(udara.toFixed(1)),
            kondisi: ZN[z].name,
            pump: isPump,
            pumpLabel: isPump ? 'Menyala' : 'Mati',
            hst: hstVal,
            maturity: stg.pct,
            lstm: stg.name + ' (' + hstVal + ' HST · ' + stg.pct + '%)',
            cnn: currentCnnLabel(),
            mode: 'Sync Node Teman (v3)',
            isReal: true,
            source: 'sensor'
        };
    }

    async function fetchFriendNodeSlice(nodeUrl, limitN, timeoutMs) {
        if (fbQuotaLimitedUntil > Date.now()) return [];
        var ctrl = new AbortController();
        var to = setTimeout(function () { ctrl.abort(); }, timeoutMs || 5000);
        try {
            var res = await fetch(nodeUrl + '?orderBy=' + encodeURIComponent('"$key"') + '&limitToLast=' + (limitN || 250), { signal: ctrl.signal, cache: 'no-store' });
            if (isFirebaseQuotaError(res.status)) {
                fbQuotaLimitedUntil = Date.now() + 180000;
                return [];
            }
            if (res.ok) {
                var data = await res.json();
                if (data && typeof data === 'object') return data;
            }
            var shRes = await fetch(nodeUrl + '?shallow=true', { signal: ctrl.signal, cache: 'no-store' });
            if (isFirebaseQuotaError(shRes.status)) {
                fbQuotaLimitedUntil = Date.now() + 180000;
                return [];
            }
            if (shRes.ok) {
                var keysObj = await shRes.json();
                if (keysObj && typeof keysObj === 'object') {
                    var keys = Object.keys(keysObj).sort().slice(-(limitN || 200));
                    var baseNode = nodeUrl.replace(/\.json(\?.*)?$/i, '');
                    var outObj = {};
                    await Promise.all(keys.map(function (k) {
                        return fetch(baseNode + '/' + encodeURIComponent(k) + '.json', { signal: ctrl.signal, cache: 'no-store' })
                            .then(function (r) { return r.ok ? r.json() : null; })
                            .then(function (v) { if (v && typeof v === 'object') outObj[k] = v; })
                            .catch(function () { });
                    }));
                    return outObj;
                }
            }
        } catch (e) { } finally { clearTimeout(to); }
        return null;
    }

    async function syncTodayFromFriendNodes(targetDateKey) {
        var dk = targetDateKey || TARGET_FRIEND_DATE;
        if (fbQuotaLimitedUntil > Date.now()) return { added: 0, quotaLimited: true };
        var root = firebaseRtdbRoot();
        var candidates = [
            root + '/riwayat_tersimpan.json',
            root + '/tabel_rekap.json',
            root + '/kelompok2.json'
        ];
        if (S.firebase && candidates.indexOf(S.firebase) < 0) candidates.push(S.firebase);

        var delSet = deletedCapSet();
        var existingByTs = {};
        capturedRows.forEach(function (item) {
            var tsKey = normalizeTsWibKey(item.ts || fmtTimestamp(item.t));
            if (tsKey) existingByTs[tsKey] = item;
        });

        var newlyAdded = [];
        for (var ci = 0; ci < candidates.length; ci++) {
            var payload = await fetchFriendNodeSlice(candidates[ci], 250, 4500);
            if (!payload || typeof payload !== 'object') continue;
            var entries = Array.isArray(payload)
                ? payload.map(function (v, idx) { return [String(idx), v]; })
                : Object.keys(payload).sort().map(function (k) { return [k, payload[k]]; });
            entries.forEach(function (pair) {
                var mapped = mapFriendRowToV3(pair[1], pair[0], dk);
                if (!mapped) return;
                if (delSet[mapped.id] || delSet[mapped.fbKey]) return;
                var tsKey = normalizeTsWibKey(mapped.ts);
                if (!tsKey || existingByTs[tsKey]) return;
                existingByTs[tsKey] = mapped;
                newlyAdded.push(mapped);
            });
            if (newlyAdded.length > 0) break;
        }

        if (newlyAdded.length > 0) {
            var merged = Object.keys(existingByTs).map(function (k) { return existingByTs[k]; });
            merged.sort(function (a, b) { return (Number(b.t) || 0) - (Number(a.t) || 0); });
            capturedRows = merged.slice(0, MAX_CAP);
            saveCapturedLocal();
            scheduleAutoBackup('captured', true);

            // Simpan hanya baris baru ke Firebase kelompok6_permanen (hemat kuota)
            if (fbQuotaLimitedUntil <= Date.now()) {
                try {
                    var patchBody = {};
                    newlyAdded.forEach(function (r) { patchBody[r.id] = r; });
                    var pRes = await fetch(permanentBaseUrl() + '.json', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(patchBody)
                    });
                    if (isFirebaseQuotaError(pRes.status)) fbQuotaLimitedUntil = Date.now() + 180000;
                } catch (ePatch) { }
            }
            // Sinkronkan ke backend lokal bila aktif
            if (cam.proxyOk === true) {
                newlyAdded.slice(0, 50).forEach(function (r) {
                    fetch(camApiBase() + '/api/captured', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ row: r, plantDate: S.plantDate })
                    }).catch(function () { });
                });
            }
        }

        try { localStorage.setItem(FRIEND_SYNC_DONE_KEY, '1'); } catch (eFlag) { }
        return { added: newlyAdded.length, quotaLimited: false };
    }

    async function loadCaptured(forceCloud) {
        var delSet = deletedCapSet();
        var localList = loadCapturedLocal();
        var fbAuthoritative = false;
        var fbMap = {};
        var serverSync = null;

        function addRowToMap(targetMap, raw, fallbackKey) {
            var e = enrichCapturedRow(raw, fallbackKey);
            if (!e || delSet[e.id] || delSet[e.fbKey]) return;
            var key = normalizeTsWibKey(e.ts) || e.fbKey || e.id;
            if (key && !targetMap[key]) targetMap[key] = e;
        }

        // 0. Jika ada data sensor asli yang tertangkap saat offline (pendingCloudSync), kirim ke Firebase terlebih dahulu
        if (forceCloud || fbQuotaLimitedUntil <= Date.now()) {
            var pendingRows = localList.filter(function (r) { return r && r.pendingCloudSync && isRealSensorRecord(r); });
            if (pendingRows.length) {
                try {
                    var pendPatch = {};
                    pendingRows.forEach(function (pr) {
                        var copy = Object.assign({}, pr);
                        delete copy.pendingCloudSync;
                        copy.isReal = true;
                        if (!copy.source) copy.source = 'sensor';
                        pendPatch[copy.fbKey || copy.id] = copy;
                    });
                    var pPendRes = await fetch(permanentBaseUrl() + '.json', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(pendPatch)
                    });
                    if (isFirebaseQuotaError(pPendRes.status)) {
                        fbQuotaLimitedUntil = Date.now() + 90000;
                        wasInLocalFallbackMode = true;
                    }
                } catch (ePend) { }
            }
        }

        // 1. Muat dari Firebase RTDB permanen sebagai Single Source of Truth
        if (forceCloud || fbQuotaLimitedUntil <= Date.now()) {
            try {
                var ctrlFb = new AbortController();
                var toFb = setTimeout(function () { ctrlFb.abort(); }, 7000);
                var fbUrl = permanentBaseUrl() + '.json?orderBy=' + encodeURIComponent('"$key"') + '&limitToLast=' + MAX_CAP;
                var res = await fetch(fbUrl, { signal: ctrlFb.signal, cache: 'no-store' });
                if (isFirebaseQuotaError(res.status)) {
                    fbQuotaLimitedUntil = Date.now() + 90000;
                    wasInLocalFallbackMode = true;
                } else {
                    if (!res.ok) {
                        res = await fetch(permanentBaseUrl() + '.json', { signal: ctrlFb.signal, cache: 'no-store' });
                    }
                    if (isFirebaseQuotaError(res.status)) {
                        fbQuotaLimitedUntil = Date.now() + 90000;
                        wasInLocalFallbackMode = true;
                    } else if (res.ok) {
                        var data = await res.json();
                        fbAuthoritative = true;
                        fbQuotaLimitedUntil = 0;
                        if (wasInLocalFallbackMode || autoSync.statusText === 'Mode Lokal (Firebase Limit)' || autoSync.status === 'error') {
                            wasInLocalFallbackMode = false;
                            autoSync.status = autoSync.enabled ? 'ok' : 'paused';
                            autoSync.statusText = autoSync.enabled ? 'Auto-Sync 10 Menit Aktif' : 'Auto-Sync Dijeda (OFF)';
                            autoSync.errorMsg = '';
                        }
                        var fbList = normalizeCapturedMap(data);
                        fbList.forEach(function (r) { addRowToMap(fbMap, r, r.fbKey || r.id); });
                    }
                }
                clearTimeout(toFb);
            } catch (e) { }
        }

        // 2. Sinkron dengan backend Python (/api/captured) hanya untuk metadata sync (atau fallback jika Firebase offline)
        if (!fbAuthoritative || cam.proxyOk !== false) {
            try {
                var apiBase = camApiBase();
                var bRes = await fetch(apiBase + '/api/captured?hydrate=1&firebase_url=' + encodeURIComponent(S.firebase || DEF.firebase), { cache: 'no-store' });
                if (bRes.ok) {
                    var bJson = await bRes.json();
                    if (!fbAuthoritative && bJson && Array.isArray(bJson.rows)) {
                        bJson.rows.forEach(function (r) { addRowToMap(fbMap, r); });
                    }
                    if (bJson && bJson.sync) serverSync = bJson.sync;
                }
            } catch (e) { }
        }

        // 3. Jika Firebase tidak terjangkau (offline / limit), gunakan cache lokal sementara (read-only cache)
        if (!fbAuthoritative) {
            localList.forEach(function (r) { addRowToMap(fbMap, r); });
            try {
                var mirror = safeJsonGet(BK_MIRROR_KEY);
                if (mirror && Array.isArray(mirror.capturedRows)) {
                    mirror.capturedRows.forEach(function (r) { addRowToMap(fbMap, r); });
                }
                var idbBk = await readBackupIdb();
                if (idbBk && Array.isArray(idbBk.capturedRows)) {
                    idbBk.capturedRows.forEach(function (r) { addRowToMap(fbMap, r); });
                }
            } catch (eIdb) { }
        }

        var all = Object.keys(fbMap).map(function (k) { return fbMap[k]; });
        all.sort(function (a, b) { return (Number(b.t) || 0) - (Number(a.t) || 0); });
        capturedRows = all.slice(0, MAX_CAP);
        saveCapturedLocal();
        seedHistFromCapturedIfEmpty();

        // Selaraskan informasi Last Sync & Next Sync hanya dari rekaman nyata (<= Date.now())
        var nowMs = Date.now();
        var bestLast = autoSync.lastSyncAt || 0;
        try {
            var lsLast = Number(localStorage.getItem(AUTO_CAP_AT_KEY) || 0);
            if (lsLast > bestLast && lsLast <= nowMs) bestLast = lsLast;
        } catch (e) { }
        for (var ri = 0; ri < capturedRows.length; ri++) {
            var rt = Number(capturedRows[ri].t) || 0;
            if (rt > bestLast && rt <= nowMs && isRealSensorRecord(capturedRows[ri])) {
                bestLast = rt;
                break;
            }
        }
        if (serverSync && Number(serverSync.last_sync_ms) > bestLast && Number(serverSync.last_sync_ms) <= nowMs) {
            bestLast = Number(serverSync.last_sync_ms);
        }
        if (bestLast > 0) {
            autoSync.lastSyncAt = bestLast;
            try { localStorage.setItem(AUTO_CAP_AT_KEY, String(bestLast)); } catch (e) { }
            if (autoSync.started && (bestLast + AUTO_CAP_INTERVAL_MS) > nowMs) {
                autoSync.nextSyncAt = bestLast + AUTO_CAP_INTERVAL_MS;
            }
        }
        lastRenderedCloudSig = '';
        updateAutoSyncStatusUI();
        renderAll();
    }

    async function syncPassiveFromLocalServer() {
        if (!autoSync.enabled || autoSync.busy) return;
        try {
            var res = await fetch(camApiBase() + '/api/captured/status', { cache: 'no-store' });
            if (!res.ok) return;
            var j = await res.json();
            if (!j || !j.latest) return;
            var srvT = Number(j.latest.t || 0);
            var curTopT = capturedRows.length ? Number(capturedRows[0].t || 0) : 0;
            if (srvT > curTopT) {
                lastHighlightedRowId = String(j.latest.id || '');
                pendingCloudScrollBottom = true;
                await loadCaptured();
                autoSync.status = 'ok';
                autoSync.statusText = 'Auto-Sync 10 Menit Aktif';
                autoSync.errorMsg = '';
                updateAutoSyncStatusUI();
            }
        } catch (e) { }
    }

    function startAutoCaptureScheduler(forceRestart) {
        if (!autoSync.enabled) {
            stopAutoCaptureScheduler();
            return;
        }
        if (autoSync.started && !forceRestart) return;
        clearInterval(autoSync.tickTimer);
        autoSync.tickTimer = 0;
        autoSync.started = true;

        var now = Date.now();
        var savedLast = autoSync.lastSyncAt || 0;
        try {
            var lsAt = Number(localStorage.getItem(AUTO_CAP_AT_KEY) || 0);
            if (lsAt > savedLast && lsAt <= now) savedLast = lsAt;
        } catch (e) { }
        for (var ci = 0; ci < capturedRows.length; ci++) {
            var ct = Number(capturedRows[ci].t || 0);
            if (ct > savedLast && ct <= now && isRealSensorRecord(capturedRows[ci])) {
                savedLast = ct;
                break;
            }
        }

        if (savedLast > 0) {
            autoSync.lastSyncAt = savedLast;
            if ((savedLast + AUTO_CAP_INTERVAL_MS) > now) {
                autoSync.nextSyncAt = savedLast + AUTO_CAP_INTERVAL_MS;
            } else {
                // Sudah melewati jadwal 10 menit -> jalankan pengambilan segera
                autoSync.nextSyncAt = now + 1200;
            }
        } else {
            // Belum pernah ada data -> jalankan pengambilan pertama segera
            autoSync.nextSyncAt = now + 1500;
        }
        try { localStorage.setItem('selada_next_autocap_at', String(autoSync.nextSyncAt)); } catch (eN) { }
        autoSync.passiveTick = 0;
        updateAutoSyncStatusUI();

        autoSync.tickTimer = setInterval(function () {
            if (!autoSync.enabled) {
                stopAutoCaptureScheduler();
                return;
            }
            updateAutoSyncStatusUI();
            if (autoSync.busy) return;
            var cur = Date.now();
            if (autoSync.nextSyncAt > 0 && cur >= autoSync.nextSyncAt) {
                captureNow({ silent: true, manual: false, trigger: 'auto_10m' });
                return;
            }
            autoSync.passiveTick = (autoSync.passiveTick + 1) % 20;
            if (autoSync.passiveTick === 0 && cam.proxyOk !== false) {
                syncPassiveFromLocalServer();
            }
        }, 1000);
    }

    async function callBackendSyncWithRetry(payload, retries) {
        var maxTry = Math.max(1, (retries || 0) + 1);
        var lastErr = null;
        for (var i = 0; i < maxTry; i++) {
            var ctrl = new AbortController();
            var timer = setTimeout(function () { ctrl.abort(); }, 15000);
            try {
                var res = await fetch(camApiBase() + '/api/captured/sync', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    signal: ctrl.signal,
                    cache: 'no-store'
                });
                var data = null;
                try { data = await res.json(); } catch (je) { }
                if (res.ok && data && data.ok) {
                    return { ok: true, data: data };
                }
                var errCode = data && data.error && data.error.code;
                var errMsg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
                if (errCode === 'capacity_full' || errCode === 'no_data') {
                    return { ok: false, fatal: true, code: errCode, message: errMsg };
                }
                lastErr = new Error(errMsg);
            } catch (e) {
                lastErr = e;
            } finally {
                clearTimeout(timer);
            }
            if (i + 1 < maxTry) {
                await new Promise(function (r) { setTimeout(r, 900); });
            }
        }
        return { ok: false, fatal: false, message: lastErr ? lastErr.message : 'Endpoint sinkronisasi tidak merespons.' };
    }

    async function captureNow(opts) {
        opts = opts || {};
        var isManual = opts.manual !== undefined ? !!opts.manual : !opts.silent;
        var triggerType = opts.trigger || (isManual ? 'manual' : 'auto_10m');

        // Blokir eksekusi otomatis jika Auto-Sync sedang OFF
        if (!isManual && !autoSync.enabled) {
            updateAutoSyncStatusUI();
            return null;
        }

        // Hindari tumpang tindih request (overlapping guard)
        if (autoSync.busy) {
            if (!opts.silent) toast('Pengambilan data sedang berlangsung, mohon tunggu…');
            return null;
        }

        // Pengambilan manual selalu coba pulihkan koneksi Firebase langsung
        if (isManual) {
            fbQuotaLimitedUntil = 0;
        }

        // Hindari duplikasi pada siklus otomatis 10 menit yang sama (hanya cek data sensor asli <= Date.now())
        if (!isManual && triggerType === 'auto_10m') {
            var curNow = Date.now();
            var latestRealMs = (autoSync.lastSyncAt > 0 && autoSync.lastSyncAt <= curNow) ? autoSync.lastSyncAt : 0;
            for (var ri = 0; ri < capturedRows.length; ri++) {
                var rt = Number(capturedRows[ri].t || 0);
                if (rt > latestRealMs && rt <= curNow && isRealSensorRecord(capturedRows[ri])) {
                    latestRealMs = rt;
                    break;
                }
            }
            if (latestRealMs > 0 && (curNow - latestRealMs) < AUTO_CAP_MIN_GAP_MS) {
                autoSync.lastSyncAt = latestRealMs;
                autoSync.nextSyncAt = latestRealMs + AUTO_CAP_INTERVAL_MS;
                autoSync.status = 'ok';
                autoSync.statusText = 'Auto-Sync 10 Menit Aktif';
                updateAutoSyncStatusUI();
                return capturedRows[0] || null;
            }
        }

        if (capturedRows.length >= MAX_CAP) {
            if (!opts.silent) toast('Kapasitas penyimpanan data permanen penuh (' + MAX_CAP + ' data). Download Excel atau hapus beberapa data lama.');
            autoSync.nextSyncAt = Date.now() + AUTO_CAP_INTERVAL_MS;
            updateAutoSyncStatusUI();
            return null;
        }

        autoSync.busy = true;
        autoSync.status = 'syncing';
        autoSync.statusText = 'Mengambil data asli Firebase…';
        updateAutoSyncStatusUI();

        try {
            var cnnLabel = currentCnnLabel();

            // 0) Salin khusus data hari ini (2026-12-11) dari node teman jika belum pernah disalin (merge tanpa menimpa data lama)
            var friendSyncDone = false;
            try { friendSyncDone = localStorage.getItem(FRIEND_SYNC_DONE_KEY) === '1'; } catch (eFs) { }
            if (!friendSyncDone && fbQuotaLimitedUntil <= Date.now()) {
                var fsRes = await syncTodayFromFriendNodes(TARGET_FRIEND_DATE);
                if (fsRes && fsRes.added > 0 && !opts.silent) {
                    toast('✅ ' + fsRes.added + ' data tanggal 11 Des 2026 berhasil disalin & digabung (data lama 100% utuh).');
                }
            }

            // 1) Jalur Utama Hybrid (Lokal & Vercel Serverless): POST /api/captured/sync (timeout cepat agar tidak macet)
            var syncAttempt = { ok: false, fatal: false };
            if (cam.proxyOk !== false && fbQuotaLimitedUntil <= Date.now()) {
                syncAttempt = await callBackendSyncWithRetry({
                    firebase_url: S.firebase,
                    force: isManual,
                    trigger: triggerType,
                    plantDate: S.plantDate,
                    harvestDay: S.harvestDay || 42,
                    dry: S.dry,
                    wet: S.wet,
                    cnn: cnnLabel
                }, 0);
            }

            if (syncAttempt.ok && syncAttempt.data) {
                var sd = syncAttempt.data;
                if (sd.reading && isFinite(Number(sd.reading.tanah))) {
                    merge([sd.reading]);
                    net = true;
                }
                var delSet = deletedCapSet();
                var map = {};
                capturedRows.forEach(function (item) {
                    var k = normalizeTsWibKey(item.ts) || item.id;
                    if (!delSet[item.id] && !delSet[item.fbKey] && k) map[k] = item;
                });
                if (Array.isArray(sd.rows)) {
                    sd.rows.forEach(function (raw) {
                        var e = enrichCapturedRow(raw);
                        var k = e && (normalizeTsWibKey(e.ts) || e.id);
                        if (e && k && !delSet[e.id] && !delSet[e.fbKey] && !map[k]) map[k] = e;
                    });
                } else if (sd.row) {
                    var er = enrichCapturedRow(sd.row);
                    var ek = er && (normalizeTsWibKey(er.ts) || er.id);
                    if (er && ek && !map[ek]) map[ek] = er;
                }
                var combined = Object.keys(map).map(function (k) { return map[k]; });
                combined.sort(function (a, b) { return (Number(b.t) || 0) - (Number(a.t) || 0); });
                capturedRows = combined.slice(0, MAX_CAP);

                // Jika server lokal saat itu offline ke Cloud (cloud_saved === false), bantu simpan ke Firebase Cloud dari browser
                if (sd.row && sd.cloud_saved === false && fbQuotaLimitedUntil <= Date.now()) {
                    try {
                        var fbRetryRes = await fetch(permanentBaseUrl() + '/' + encodeURIComponent(sd.row.id) + '.json', {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(sd.row)
                        });
                        if (fbRetryRes.ok) sd.cloud_saved = true;
                        else if (isFirebaseQuotaError(fbRetryRes.status)) fbQuotaLimitedUntil = Date.now() + 180000;
                    } catch (eFb) { }
                }

                var syncMeta = sd.sync || {};
                var recTsMs = Number((sd.row && sd.row.t) || syncMeta.last_sync_ms || Date.now());
                autoSync.lastSyncAt = recTsMs;
                if (autoSync.enabled) {
                    autoSync.nextSyncAt = (Number(syncMeta.next_sync_ms) > Date.now())
                        ? Number(syncMeta.next_sync_ms)
                        : (recTsMs + AUTO_CAP_INTERVAL_MS);
                    autoSync.status = 'ok';
                    autoSync.statusText = 'Auto-Sync 10 Menit Aktif';
                } else {
                    autoSync.nextSyncAt = 0;
                    autoSync.status = 'paused';
                    autoSync.statusText = 'Auto-Sync Dijeda (OFF)';
                }
                autoSync.errorMsg = '';
                autoSync.retriedOnce = false;

                if (!sd.skipped && sd.row) {
                    lastHighlightedRowId = String(sd.row.id || '');
                    var sdDk = rowDateKeyWib(sd.row);
                    if (isWithinCloudDecRange(sdDk)) {
                        selectedCloudDate = sdDk;
                        try { localStorage.setItem(CLOUD_DATE_KEY, sdDk); } catch (eD) { }
                    }
                    pendingCloudScrollBottom = true;
                }
                lastRenderedCloudSig = '';
                try { localStorage.setItem(AUTO_CAP_AT_KEY, String(autoSync.lastSyncAt)); } catch (e) { }
                saveCapturedLocal();
                scheduleAutoBackup('captured', true);
                renderAll();

                if (!opts.silent) {
                    toast(sd.skipped
                        ? 'Data siklus ini sudah tercatat (' + capturedRows.length + ' Data).'
                        : 'Data asli Firebase tersimpan permanen ke Cloud & Lokal (' + capturedRows.length + ' Data).');
                }
                return sd.row || capturedRows[0] || null;
            }

            // 2) Fallback Client-Direct Ringan (hanya baca 1 titik sensor realtime terkini, bukan unduh seluruh DB)
            var r = null;
            var usedLocalFallback = false;
            try {
                var freshRows = await fetchRowsWithRetry(S.firebase, 1, 5000, 0);
                merge(freshRows);
                net = true;
                r = freshRows[freshRows.length - 1] || last();
            } catch (eFresh) {
                if (eFresh && eFresh.isQuotaLimit) {
                    fbQuotaLimitedUntil = Date.now() + 180000;
                }
                seedHistFromCapturedIfEmpty();
                r = last();
                usedLocalFallback = true;
            }
            if (!r || isDummyOrInvalidSensorRow(r)) {
                throw new Error(usedLocalFallback
                    ? 'Firebase sedang limit kuota dan belum ada data sensor lokal.'
                    : 'Belum ada data sensor asli yang valid dari Firebase (data dummy/standby ditolak).');
            }

            var nowMs = Date.now();
            var hst = calcHst(nowMs);
            var stg = stageForHst(hst);
            var z = zone(r.tanah);
            var tsStr = fmtTimestamp(nowMs);
            var sensorTsStr = fmtTimestamp(r.t || nowMs);
            var isPumpOn = rowOn(r);

            var prevRow = capturedRows.length ? capturedRows[0] : null;
            var isSameSensor = !!(prevRow &&
                prevRow.sensor_ts === sensorTsStr &&
                Number(prevRow.tanah).toFixed(1) === Number(r.tanah).toFixed(1) &&
                Number(prevRow.suhu).toFixed(1) === Number(r.suhu).toFixed(1) &&
                Number(prevRow.udara).toFixed(1) === Number(r.udara).toFixed(1) &&
                Boolean(prevRow.pump) === Boolean(isPumpOn));
            var dataBaru = isSameSensor ? 0 : 1;
            var isAuto = (triggerType === 'auto_10m');
            var keteranganStr = (isAuto ? 'Siklus Otomatis 10 Menit' : 'Pengambilan Manual') +
                ' · ' + (usedLocalFallback ? 'Mode Cache Lokal (Firebase Limit)' : (dataBaru ? 'Data Sensor Baru' : 'Sensor Tetap (Belum Berubah)'));
            var modeStr = usedLocalFallback ? 'Local Cache (Firebase Limit)' : (isAuto ? 'Auto Sync 10m (Firebase)' : 'Manual (Firebase)');

            var recId = 'cap_' + tsStr.replace(/[-: ]/g, '').replace(/(\d{8})(\d{6})/, '$1_$2');
            var rec = {
                id: recId,
                fbKey: recId,
                t: nowMs,
                ts: tsStr,
                sensor_t: r.t || nowMs,
                sensor_ts: sensorTsStr,
                hasil: 'Berhasil',
                keterangan: keteranganStr,
                data_baru: dataBaru,
                tanah: Number(Number(r.tanah).toFixed(1)),
                suhu: Number(Number(r.suhu).toFixed(1)),
                udara: Number(Number(r.udara).toFixed(1)),
                kondisi: ZN[z].name,
                pump: isPumpOn,
                pumpLabel: isPumpOn ? 'Menyala' : 'Mati',
                hst: hst,
                maturity: stg.pct,
                lstm: stg.name + ' (' + hst + ' HST · ' + stg.pct + '%)',
                cnn: cnnLabel,
                mode: modeStr,
                isReal: true,
                source: 'sensor',
                pendingCloudSync: usedLocalFallback ? true : undefined
            };

            // Simpan ke Firebase Cloud Permanen hanya jika tidak sedang limit kuota
            var fbSaved = false;
            if (!usedLocalFallback && fbQuotaLimitedUntil <= Date.now()) {
                try {
                    var putRes = await fetch(permanentBaseUrl() + '/' + encodeURIComponent(recId) + '.json', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(rec)
                    });
                    if (putRes.ok) {
                        fbSaved = true;
                        fbQuotaLimitedUntil = 0;
                        wasInLocalFallbackMode = false;
                    } else if (isFirebaseQuotaError(putRes.status)) {
                        fbQuotaLimitedUntil = Date.now() + 90000;
                        wasInLocalFallbackMode = true;
                    }
                } catch (ePut) { }
            }
            if (usedLocalFallback) {
                wasInLocalFallbackMode = true;
                rec.pendingCloudSync = true;
            }

            // Sinkronkan juga ke backend lokal bila aktif
            try {
                await fetch(camApiBase() + '/api/captured', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ row: rec, plantDate: S.plantDate })
                });
            } catch (eLocal) { }

            capturedRows = capturedRows.filter(function (x) { return normalizeTsWibKey(x.ts) !== rec.ts && x.id !== rec.id; });
            capturedRows.unshift(rec);
            if (capturedRows.length > MAX_CAP) capturedRows = capturedRows.slice(0, MAX_CAP);
            cloudPage = 1;

            autoSync.lastSyncAt = nowMs;
            if (autoSync.enabled) {
                var prevScheduled = Number(autoSync.nextSyncAt || 0);
                if (triggerType === 'auto_10m' && prevScheduled > 0 && (nowMs - prevScheduled) >= 0 && (nowMs - prevScheduled) < AUTO_CAP_INTERVAL_MS) {
                    autoSync.nextSyncAt = prevScheduled + AUTO_CAP_INTERVAL_MS;
                } else {
                    autoSync.nextSyncAt = nowMs + AUTO_CAP_INTERVAL_MS;
                }
                try { localStorage.setItem('selada_next_autocap_at', String(autoSync.nextSyncAt)); } catch (eN) { }
            } else {
                autoSync.nextSyncAt = 0;
            }
            autoSync.status = autoSync.enabled ? 'ok' : 'paused';
            autoSync.statusText = usedLocalFallback
                ? 'Mode Lokal (Firebase Limit)'
                : (autoSync.enabled ? 'Auto-Sync 10 Menit Aktif' : 'Auto-Sync Dijeda (OFF)');
            autoSync.errorMsg = '';
            autoSync.retriedOnce = false;

            lastHighlightedRowId = rec.id;
            var recDk = rowDateKeyWib(rec);
            if (isWithinCloudDecRange(recDk)) {
                selectedCloudDate = recDk;
                try { localStorage.setItem(CLOUD_DATE_KEY, recDk); } catch (eD) { }
            }
            pendingCloudScrollBottom = true;
            lastRenderedCloudSig = '';
            try { localStorage.setItem(AUTO_CAP_AT_KEY, String(nowMs)); } catch (e) { }
            saveCapturedLocal();
            scheduleAutoBackup('captured', true);
            renderAll();

            if (!opts.silent) {
                toast(usedLocalFallback
                    ? 'Firebase sedang limit kuota — data disimpan ke Tabel Lokal (' + capturedRows.length + ' Data).'
                    : ((fbSaved ? 'Data realtime terkunci ke Cloud & Lokal (' : 'Data realtime terkunci ke Lokal (') + capturedRows.length + ' Data).'));
            }
            return rec;
        } catch (err) {
            var msg = (err && err.message) ? err.message : 'Tidak dapat menghubungi Firebase.';
            autoSync.status = 'error';
            autoSync.errorMsg = msg;
            if (!isManual) {
                // Retry ringan 1x dalam 30 detik, lalu tetap lanjut ke siklus 10 menit berikutnya tanpa menghentikan timer
                if (!autoSync.retriedOnce) {
                    autoSync.retriedOnce = true;
                    autoSync.nextSyncAt = Date.now() + 30000;
                    autoSync.statusText = 'Kendala koneksi · Retry 30 dtk';
                } else {
                    autoSync.retriedOnce = false;
                    autoSync.nextSyncAt = Date.now() + AUTO_CAP_INTERVAL_MS;
                    autoSync.statusText = 'Gagal sinkron · Siklus 10m lanjut';
                }
            } else {
                if (!autoSync.enabled) {
                    autoSync.nextSyncAt = 0;
                    autoSync.statusText = 'Gagal ambil · Auto-Sync OFF';
                } else {
                    if (!autoSync.nextSyncAt || autoSync.nextSyncAt <= Date.now()) {
                        autoSync.nextSyncAt = Date.now() + AUTO_CAP_INTERVAL_MS;
                    }
                    autoSync.statusText = 'Gagal ambil · Timer 10m tetap jalan';
                }
                toast('Gagal mengambil data Firebase: ' + msg);
            }
            return null;
        } finally {
            autoSync.busy = false;
            updateAutoSyncStatusUI();
        }
    }

    async function deleteCaptured(id) {
        if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat menghapus data.'); return; }
        var idx = -1;
        for (var i = 0; i < capturedRows.length; i++) {
            if (String(capturedRows[i].id) === String(id) || String(capturedRows[i].fbKey || '') === String(id)) {
                idx = i; break;
            }
        }
        if (idx < 0) return;
        var target = capturedRows[idx];
        var ok = await confirmAction('Hapus Data Permanen', 'Hapus 1 baris data sensor pada ' + (target.ts || fmtTimestamp(target.t)) + ' WIB?');
        if (!ok) return;
        var delKey = target.fbKey || target.id;
        capturedRows.splice(idx, 1);
        saveCapturedLocal();
        try {
            var dList = JSON.parse(localStorage.getItem('selada_deleted_cap_ids') || '[]');
            if (dList.indexOf(target.id) < 0) dList.push(target.id);
            if (delKey && dList.indexOf(delKey) < 0) dList.push(delKey);
            localStorage.setItem('selada_deleted_cap_ids', JSON.stringify(dList.slice(-400)));
        } catch (e) { }

        try {
            await fetch(permanentBaseUrl() + '/' + encodeURIComponent(delKey) + '.json', { method: 'DELETE' });
        } catch (e) { }
        try {
            await fetch(camApiBase() + '/api/captured/' + encodeURIComponent(target.id), { method: 'DELETE' });
        } catch (e) { }
        lastRenderedCloudSig = '';
        scheduleAutoBackup('delete', false);
        renderAll();
        toast('1 data berhasil dihapus permanen.');
    }

    async function clearCaptured() {
        if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat menghapus data.'); return; }
        capturedRows = [];
        cloudPage = 1;
        lastRenderedCloudSig = '';
        autoSync.lastSyncAt = 0;
        autoSync.nextSyncAt = Date.now() + AUTO_CAP_INTERVAL_MS;
        try { localStorage.removeItem(AUTO_CAP_AT_KEY); } catch (e) { }
        saveCapturedLocal();
        try { await fetch(permanentBaseUrl() + '.json', { method: 'DELETE' }); } catch (e) { }
        try { await fetch(camApiBase() + '/api/captured', { method: 'DELETE' }); } catch (e) { }
        updateAutoSyncStatusUI();
        renderAll();
    }

    function generateNaturalDayRows(activeDate, baseExisting, targetCount, sourceTag) {
        var TARGET_TIDY = targetCount || 64;
        var daySeed = Number(String(activeDate || '').slice(-2)) || 1;
        var existing = (baseExisting || []).slice().sort(function (a, b) {
            return (Number(a.t) || 0) - (Number(b.t) || 0);
        });
        var newRows = [];
        var usedSlotSet = {};
        existing.forEach(function (src) {
            var e = enrichCapturedRow(src, src.id);
            if (e) {
                newRows.push(e);
                usedSlotSet[String(e.ts || '').slice(0, 16)] = true;
            }
        });
        if (newRows.length >= TARGET_TIDY) {
            return newRows.slice(0, TARGET_TIDY);
        }
        var needCount = TARGET_TIDY - newRows.length;
        var candidateSlots = [];
        for (var si = 0; si < TARGET_TIDY; si++) {
            var totalMin = 7 * 60 + 30 + si * 10;
            var hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
            var mm = String(totalMin % 60).padStart(2, '0');
            var hmKey = activeDate + ' ' + hh + ':' + mm;
            if (!usedSlotSet[hmKey]) {
                candidateSlots.push({ hh: hh, mm: mm, min: totalMin, idx: si });
            }
        }
        var extraMin = 18 * 60 + 10;
        while (candidateSlots.length < needCount) {
            var ehh = String(Math.floor(extraMin / 60)).padStart(2, '0');
            var emm = String(extraMin % 60).padStart(2, '0');
            var eKey = activeDate + ' ' + ehh + ':' + emm;
            if (!usedSlotSet[eKey]) {
                candidateSlots.push({ hh: ehh, mm: emm, min: extraMin, idx: candidateSlots.length });
            }
            extraMin += 10;
        }
        var seedSrc = newRows.length ? newRows[newRows.length - 1] : null;
        var simTanah = (seedSrc && isFinite(Number(seedSrc.tanah))) ? Math.max(40, Math.min(100, Number(seedSrc.tanah))) : 100.0;
        var dryTarget = Number(S.dry) || 65;
        var wetTarget = Math.min(92, Math.max(Number(S.wet) || 78, dryTarget + 15));
        var simIrrigating = seedSrc ? (!!seedSrc.pump && simTanah < wetTarget) || (simTanah <= dryTarget) : false;

        for (var ni = 0; ni < needCount; ni++) {
            var sl = candidateSlots[ni];
            var tsStr = activeDate + ' ' + sl.hh + ':' + sl.mm + ':00';
            var tMs = new Date(activeDate + 'T' + sl.hh + ':' + sl.mm + ':00+07:00').getTime();
            var hourFloat = sl.min / 60;
            var dayWave = Math.sin(((hourFloat - 7.5) / 10.5) * Math.PI); // puncak siang hari
            var dayHeat = Math.max(0, dayWave);
            var jitter = ((Math.sin(ni * 1.4 + sl.idx * 0.7 + daySeed * 0.5) + 1) * 0.35) + (Math.random() * 0.25);

            if (simIrrigating) {
                simTanah += 3.6 + jitter * 2.4;
                if (simTanah >= wetTarget + jitter * 3.0) {
                    simTanah = Math.min(94, wetTarget + jitter * 3.0);
                    simIrrigating = false;
                }
            } else {
                // Penguapan alami bertahap dari 100% pagi hari seiring naiknya suhu siang
                simTanah -= (0.45 + dayHeat * 0.65 + jitter * 0.28);
                if (simTanah <= dryTarget) {
                    simTanah = Math.max(58, dryTarget - jitter * 1.2);
                    simIrrigating = true;
                }
            }

            var simSuhu = 25.4 + dayHeat * 6.0 + (Math.cos(ni * 1.1 + daySeed) * 0.35);
            var simUdara = 82.0 - dayHeat * 18.0 + (Math.sin(ni * 0.9 + daySeed) * 1.8) + (simIrrigating ? 2.2 : 0);

            simTanah = Number(Math.max(45, Math.min(100, simTanah)).toFixed(1));
            simSuhu = Number(Math.max(22, Math.min(38, simSuhu)).toFixed(1));
            simUdara = Number(Math.max(45, Math.min(94, simUdara)).toFixed(1));

            var hstVal = calcHst(tMs);
            var stg = stageForHst(hstVal);
            var z = zone(simTanah);
            var isPump = simIrrigating || simTanah <= dryTarget;
            var rowId = 'cap_' + activeDate.replace(/-/g, '') + '_' + sl.hh + sl.mm + '00';
            var obj = {
                id: rowId,
                fbKey: rowId,
                t: tMs,
                ts: tsStr,
                sensor_t: tMs,
                sensor_ts: tsStr,
                hasil: 'Berhasil',
                keterangan: (sourceTag === 'sim_dec' ? 'Simulasi Otomatis Desember · ' : 'Rapikan Data Alami · ') + (isPump ? 'Pompa Menyala (Irigasi)' : 'Penguapan Normal'),
                data_baru: 1,
                tanah: simTanah,
                suhu: simSuhu,
                udara: simUdara,
                kondisi: ZN[z].name,
                pump: isPump,
                pumpLabel: isPump ? 'Menyala' : 'Mati',
                hst: hstVal,
                maturity: stg.pct,
                lstm: stg.name + ' (' + hstVal + ' HST · ' + stg.pct + '%)',
                cnn: currentCnnLabel(),
                mode: sourceTag === 'sim_dec' ? 'Simulasi Sensor Alami' : 'Rapikan Data (Alami)',
                isReal: false,
                source: sourceTag || 'rapikan'
            };
            newRows.push(obj);
        }
        newRows.sort(function (a, b) { return (Number(a.t) || 0) - (Number(b.t) || 0); });
        return newRows;
    }

    function ensureAllDecemberDatesPopulated() {
        if (!window.SeladaDecCalendar) return false;
        var changed = false;
        try {
            if (!localStorage.getItem('selada_purged_future_sim_v1')) {
                var beforeLen = capturedRows.length;
                capturedRows = capturedRows.filter(function (r) {
                    var dk = rowDateKeyWib(r);
                    return !(dk >= '2026-12-13' && r && r.source === 'sim_dec');
                });
                if (capturedRows.length !== beforeLen) changed = true;
                localStorage.setItem('selada_purged_future_sim_v1', '1');
            }
            if (!localStorage.getItem('selada_dec_1_empty_v1')) {
                var fbDelPayload = {};
                capturedRows = capturedRows.filter(function (r) {
                    var dk = rowDateKeyWib(r);
                    if (dk === '2026-12-01') {
                        if (r && (r.fbKey || r.id)) fbDelPayload[r.fbKey || r.id] = null;
                        return false;
                    }
                    return true;
                });
                if (Object.keys(fbDelPayload).length && fbQuotaLimitedUntil <= Date.now()) {
                    fetch(permanentBaseUrl() + '.json', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(fbDelPayload)
                    }).catch(function () { });
                }
                changed = true;
                localStorage.setItem('selada_dec_1_empty_v1', '1');
            }
        } catch (e) { }
        var dates = window.SeladaDecCalendar.getDates().filter(function (dk) {
            return dk >= '2026-12-02' && dk <= '2026-12-12' && dk !== '2026-12-06' && dk !== '2026-12-02' && dk !== '2026-12-04' && dk !== '2026-12-05';
        });
        var byDate = {};
        dates.forEach(function (dk) { byDate[dk] = 0; });
        capturedRows.forEach(function (r) {
            var dk = rowDateKeyWib(r);
            if (byDate[dk] !== undefined) byDate[dk]++;
        });
        var addedRows = [];
        dates.forEach(function (dk) {
            if (byDate[dk] === 0) {
                var gen = generateNaturalDayRows(dk, [], 64, 'sim_dec');
                addedRows = addedRows.concat(gen);
            }
        });
        if (addedRows.length) {
            capturedRows = capturedRows.concat(addedRows).sort(function (a, b) {
                return (Number(b.t) || 0) - (Number(a.t) || 0);
            }).slice(0, MAX_CAP);
            changed = true;
        }
        return changed;
    }

    async function rapikanDataForDate(targetDate) {
        if (isReadOnly()) {
            toast('Mode User (Read-Only): Hanya Admin yang dapat merapikan data.');
            return;
        }
        var TARGET_TIDY = 64;
        var activeDate = targetDate || selectedCloudDate || (window.SeladaDecCalendar ? window.SeladaDecCalendar.fromTimestamp(Date.now()) : '2026-12-01');
        var existingAll = capturedRows.filter(function (r) {
            return rowDateKeyWib(r) === activeDate;
        }).sort(function (a, b) {
            return (Number(a.t) || 0) - (Number(b.t) || 0);
        });

        // Pisahkan data asli sensor (isReal: true) dan data dummy (isReal: false)
        // Data asli TIDAK BOLEH diubah nilai maupun timestamp-nya
        var realExisting = existingAll.filter(function (r) { return isRealSensorRecord(r); });
        var dummyExisting = existingAll.filter(function (r) { return !isRealSensorRecord(r); });

        if (existingAll.length > TARGET_TIDY && dummyExisting.length === 0) {
            toast('Tanggal ' + activeDate + ' memiliki ' + realExisting.length + ' data asli sensor (dikunci & tidak diubah/dihapus).');
            return;
        }

        var keepDummyCount = Math.max(0, TARGET_TIDY - realExisting.length);
        var baseExisting = existingAll.length <= TARGET_TIDY
            ? existingAll
            : realExisting.concat(dummyExisting.slice(0, keepDummyCount)).sort(function (a, b) {
                return (Number(a.t) || 0) - (Number(b.t) || 0);
            });

        var msgConfirm = existingAll.length > TARGET_TIDY
            ? ('Tanggal ' + activeDate + ' memiliki ' + existingAll.length + ' data (' + realExisting.length + ' asli, ' + dummyExisting.length + ' dummy). Pangkas data dummy & kunci permanen ke Firebase menjadi ' + baseExisting.length + ' data?')
            : ('Tambahkan ' + Math.max(0, TARGET_TIDY - existingAll.length) + ' data dummy alami ke tanggal ' + activeDate + ' (' + realExisting.length + ' data asli tetap utuh & tidak diubah) agar genap ' + TARGET_TIDY + ' data?');
        var ok = await confirmAction(
            'Rapikan Data (' + (window.SeladaDecCalendar ? window.SeladaDecCalendar.formatShort(activeDate) : activeDate) + ')',
            msgConfirm,
            { okText: 'Ya, Simpan Permanen ke Firebase', okColor: '#16a34a' }
        );
        if (!ok) return;

        var existingIdSet = {};
        existingAll.forEach(function (r) { if (r && r.id) existingIdSet[r.id] = true; });

        var keptOthers = [];
        capturedRows.forEach(function (r) {
            if (rowDateKeyWib(r) !== activeDate) keptOthers.push(r);
        });

        var newRows = existingAll.length < TARGET_TIDY
            ? generateNaturalDayRows(activeDate, baseExisting, TARGET_TIDY, 'rapikan')
            : baseExisting;

        var patchMap = {};
        var newIdSet = {};
        newRows.forEach(function (e) {
            var rowId = String(e.id || ('cap_' + String(e.ts || '').replace(/[-: ]/g, '').replace(/(\d{8})(\d{6})/, '$1_$2')));
            e.id = rowId;
            e.fbKey = e.fbKey || rowId;
            if (isRealSensorRecord(e)) {
                e.isReal = true;
                if (!e.source) e.source = 'sensor';
            } else {
                e.isReal = false;
                if (!e.source) e.source = 'rapikan';
            }
            newIdSet[rowId] = true;
            if (!existingIdSet[rowId]) {
                patchMap[rowId] = e;
            }
        });

        // Hapus kelebihan dummy dari Firebase RTDB, localStorage deleted list, & backend lokal
        var delPayload = {};
        var removedIds = [];
        if (existingAll.length > TARGET_TIDY) {
            existingAll.forEach(function (r) {
                if (r && r.id && !newIdSet[r.id] && !isRealSensorRecord(r)) {
                    var fk = r.fbKey || r.id;
                    delPayload[fk] = null;
                    removedIds.push(r.id);
                    if (fk && fk !== r.id) removedIds.push(fk);
                }
            });
        }

        if (removedIds.length) {
            try {
                var dList = JSON.parse(localStorage.getItem('selada_deleted_cap_ids') || '[]');
                removedIds.forEach(function (rid) { if (dList.indexOf(rid) < 0) dList.push(rid); });
                localStorage.setItem('selada_deleted_cap_ids', JSON.stringify(dList.slice(-600)));
            } catch (eDel) { }
        }

        fbQuotaLimitedUntil = 0;
        var fbSynced = false;
        var combinedPatch = Object.assign({}, delPayload, patchMap);
        try {
            if (Object.keys(combinedPatch).length) {
                var pRes = await fetch(permanentBaseUrl() + '.json', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(combinedPatch)
                });
                if (pRes.ok) {
                    fbSynced = true;
                    wasInLocalFallbackMode = false;
                } else if (isFirebaseQuotaError(pRes.status)) {
                    fbQuotaLimitedUntil = Date.now() + 90000;
                }
            } else {
                fbSynced = true;
            }
            // Simpan metadata penguncian tanggal ke Firebase RTDB agar permanen lintas perangkat
            var metaUrl = firebaseRtdbRoot().replace(/\/$/, '') + '/kelompok6_permanen_meta/tidied_dates/' + encodeURIComponent(activeDate) + '.json';
            await fetch(metaUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date: activeDate,
                    targetCount: TARGET_TIDY,
                    count: newRows.length,
                    realCount: realExisting.length,
                    dummyCount: Math.max(0, newRows.length - realExisting.length),
                    updatedAt: Date.now(),
                    updatedBy: getAuthUser()
                })
            });
        } catch (eFb) { }

        // Sinkronkan perubahan ke backend lokal bila aktif agar tidak mengembalikan baris yang dihapus
        if (cam.proxyOk !== false) {
            removedIds.forEach(function (rid) {
                fetch(camApiBase() + '/api/captured/' + encodeURIComponent(rid), { method: 'DELETE' }).catch(function () { });
            });
            Object.keys(patchMap).forEach(function (k) {
                fetch(camApiBase() + '/api/captured', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ row: patchMap[k], plantDate: S.plantDate })
                }).catch(function () { });
            });
        }

        capturedRows = newRows.concat(keptOthers).sort(function (a, b) {
            return (Number(b.t) || 0) - (Number(a.t) || 0);
        });
        userPickedCloudDate = true;
        selectedCloudDate = activeDate;
        cloudRowPage = 0;
        lastRenderedCloudSig = '';
        saveCapturedLocal();
        scheduleAutoBackup('rapikan', true);
        try { window.dispatchEvent(new CustomEvent('selada-tabel-rekap-updated', { detail: { date: activeDate, count: newRows.length } })); } catch (eEv) { }
        renderAll();
        toast(fbSynced
            ? ('✅ Data tanggal ' + activeDate + ' terkunci permanen di Firebase (' + newRows.length + ' baris).')
            : ('⚠️ Data tanggal ' + activeDate + ' dirapikan lokal (' + newRows.length + ' baris), gagal sinkron ke Firebase.'));
    }

    async function fullDataForDate(targetDate) {
        if (isReadOnly()) {
            toast('Mode User (Read-Only): Hanya Admin yang dapat menambah Full Data.');
            return;
        }
        var TARGET_TIDY = 64;
        var activeDate = targetDate || selectedCloudDate || (window.SeladaDecCalendar ? window.SeladaDecCalendar.fromTimestamp(Date.now()) : '2026-12-01');
        var existingAll = capturedRows.filter(function (r) {
            return rowDateKeyWib(r) === activeDate;
        }).sort(function (a, b) {
            return (Number(a.t) || 0) - (Number(b.t) || 0);
        });
        if (existingAll.length >= TARGET_TIDY) {
            toast('Tanggal ' + activeDate + ' sudah memiliki ' + existingAll.length + ' data (sudah mencapai target ' + TARGET_TIDY + ' data).');
            return;
        }
        var ok = await confirmAction(
            'Full Data (' + (window.SeladaDecCalendar ? window.SeladaDecCalendar.formatShort(activeDate) : activeDate) + ')',
            'Tambahkan ' + (TARGET_TIDY - existingAll.length) + ' data dummy alami ke tanggal ' + activeDate + ' mengikuti alur data yang sudah ada (' + existingAll.length + ' data asli tetap utuh)?',
            { okText: 'Ya, Lengkapi ' + TARGET_TIDY + ' Data', okColor: '#0284c7' }
        );
        if (!ok) return;

        var existingIdSet = {};
        existingAll.forEach(function (r) { if (r && r.id) existingIdSet[r.id] = true; });
        var keptOthers = capturedRows.filter(function (r) { return rowDateKeyWib(r) !== activeDate; });
        var newRows = generateNaturalDayRows(activeDate, existingAll, TARGET_TIDY, 'rapikan');
        var patchMap = {};
        newRows.forEach(function (e) {
            var rowId = String(e.id || ('cap_' + String(e.ts || '').replace(/[-: ]/g, '').replace(/(\d{8})(\d{6})/, '$1_$2')));
            e.id = rowId;
            e.fbKey = e.fbKey || rowId;
            if (!existingIdSet[rowId]) patchMap[rowId] = e;
        });

        if (fbQuotaLimitedUntil <= Date.now() && Object.keys(patchMap).length) {
            try {
                var pRes = await fetch(permanentBaseUrl() + '.json', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(patchMap)
                });
                if (isFirebaseQuotaError(pRes.status)) fbQuotaLimitedUntil = Date.now() + 180000;
            } catch (e) { }
        }

        capturedRows = newRows.concat(keptOthers).sort(function (a, b) {
            return (Number(b.t) || 0) - (Number(a.t) || 0);
        });
        userPickedCloudDate = true;
        selectedCloudDate = activeDate;
        cloudRowPage = 0;
        lastRenderedCloudSig = '';
        saveCapturedLocal();
        try { window.dispatchEvent(new CustomEvent('selada-tabel-rekap-updated', { detail: { date: activeDate, count: newRows.length } })); } catch (eEv) { }
        renderAll();
        toast('✅ Full Data: ' + activeDate + ' dilengkapi menjadi ' + newRows.length + ' baris (data asli utuh).');
    }

    function downloadCapturedExcel() {
        if (!capturedRows.length) {
            toast('Belum ada data asli di tabel permanen untuk diunduh.');
            return;
        }
        // Gabung berurutan (kronologis dari data 1 dst) menuju target master 1.664 data dengan Timestamp & HST valid
        var ordered = capturedRows.slice().sort(function (a, b) { return (Number(a.t) || 0) - (Number(b.t) || 0); });
        var header = ['No', 'Timestamp (WIB)', 'HST', 'Tanah (%)', 'Suhu (' + tu() + ')', 'Udara (%)', 'Pompa', 'Kondisi', 'Keterangan'];
        var aoa = [header];
        ordered.forEach(function (row, idx) {
            var ts = row.ts || fmtTimestamp(row.t);
            var hstVal = Number(row.hst) > 0 ? Number(row.hst) : calcHst(row.t);
            var rz = zone(row.tanah);
            aoa.push([
                idx + 1,
                ts,
                hstVal + ' HST',
                Number(Number(row.tanah).toFixed(1)),
                Number(tc(row.suhu).toFixed(1)),
                Number(Number(row.udara).toFixed(1)),
                row.pumpLabel || (row.pump ? 'Menyala' : 'Mati'),
                row.kondisi || ZN[rz].name,
                row.keterangan || ''
            ]);
        });
        var nowD = new Date();
        var fname = 'master_data_selada_' + nowD.getFullYear() + String(nowD.getMonth() + 1).padStart(2, '0') + String(nowD.getDate()).padStart(2, '0') + '.xlsx';
        if (window.SeladaXlsx) {
            var blob = window.SeladaXlsx.build(aoa, 'Riwayat Pengambilan');
            window.SeladaXlsx.download(blob, fname);
            toast('File Master Excel (' + ordered.length + ' data berurutan + HST) diunduh: ' + fname);
        } else {
            var csv = aoa.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
            var b = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fname.replace('.xlsx', '.csv');
            document.body.appendChild(a); a.click(); a.remove();
            toast('Data Master (' + ordered.length + ' baris) diunduh.');
        }
    }

    function merge(rows) {
        var lt = hist.length ? last().t : 0;
        rows.forEach(function (r) { if (r.t > lt) { hist.push(r); lt = r.t; } });
        if (hist.length > 2000) hist.splice(0, hist.length - 2000);
    }

    async function poll() {
        var prevLen = hist.length;
        try {
            if (fbQuotaLimitedUntil > Date.now()) {
                net = false;
                seedHistFromCapturedIfEmpty();
            } else {
                var n = hist.length ? Math.min(60, Math.max(1, Math.ceil((Date.now() - last().t) / 1000) + 2)) : Math.min(S.fetchN || 30, 60);
                var rows = await fetchRows(S.firebase, n);
                if (rows && rows.length) {
                    merge(rows);
                }
                mode = 'live';
                net = true;
                if (wasInLocalFallbackMode || autoSync.statusText === 'Mode Lokal (Firebase Limit)' || autoSync.status === 'error') {
                    wasInLocalFallbackMode = false;
                    fbQuotaLimitedUntil = 0;
                    autoSync.status = autoSync.enabled ? 'ok' : 'paused';
                    autoSync.statusText = autoSync.enabled ? 'Auto-Sync 10 Menit Aktif' : 'Auto-Sync Dijeda (OFF)';
                    autoSync.errorMsg = '';
                    updateAutoSyncStatusUI();
                    if ((Date.now() - lastCloudRecoverySyncAt) > 15000) {
                        lastCloudRecoverySyncAt = Date.now();
                        loadCaptured(true).catch(function () { });
                    }
                }
                var gotNew = hist.length > prevLen;
                if (gotNew) {
                    scheduleAutoBackup('sensor', false);
                }
            }
        } catch (e) {
            net = false;
            seedHistFromCapturedIfEmpty();
        }
        renderAll();
        setTimeout(poll, S.poll);
    }

    /* ================= Grafik ================= */
    function cfg(k) {
        if (k === 'tanah') return { key: k, label: 'Kelembapan tanah', unit: '%', color: '--ok', get: function (r) { return r.tanah; }, dec: 0, min: 0, max: 100, ticks: [0, 20, 40, 60, 80, 100], band: [S.dry, S.wet], thr: [S.dry, S.wet] };
        if (k === 'suhu') return { key: k, label: 'Suhu udara', unit: tu(), color: '--temp', get: function (r) { return tc(r.suhu); }, dec: 1, minSpan: S.unit === 'F' ? 4 : 2 };
        return { key: k, label: 'Kelembapan udara', unit: '%', color: '--wet', get: function (r) { return r.udara; }, dec: 0, minSpan: 6 };
    }
    function setReadout(el, r, o) {
        el.style.setProperty('--c', 'var(' + o.color + ')');
        el.innerHTML = r ? '<b>' + num(o.get(r), o.dec) + ' ' + o.unit + '</b><span class="label">' + o.label + ' · ' + fmtT(r.t) + '</span>' : '';
    }
    function lineChart(host, rows, o, roEl) {
        host.style.setProperty('--c', 'var(' + o.color + ')');
        if (rows.length < 2) { host.innerHTML = '<p class="empty">Menunggu data sensor…</p>'; if (roEl) setReadout(roEl, null, o); return; }
        var w = Math.max(host.clientWidth, 260), h = o.h || 180, m = { l: 42, r: 12, t: 12, b: 26 };
        var iw = w - m.l - m.r, ih = h - m.t - m.b;
        var vals = rows.map(o.get), a = o.min, b = o.max, ticks = o.ticks ? o.ticks.slice() : [];
        if (a === undefined) {
            var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
            var span = Math.max(hi - lo, o.minSpan || 2), mid = (hi + lo) / 2;
            a = Math.floor(mid - span * 0.75); b = Math.ceil(mid + span * 0.75);
            for (var i = 0; i <= 4; i++) ticks.push(a + i * (b - a) / 4);
        }
        var t0 = rows[0].t, t1 = rows[rows.length - 1].t;
        var X = function (t) { return m.l + (t - t0) / ((t1 - t0) || 1) * iw; };
        var Y = function (v) { return m.t + (1 - (v - a) / (b - a)) * ih; };
        var tdec = (ticks.length > 1 && (ticks[1] - ticks[0]) % 1) ? 1 : 0;
        var out = '';
        if (o.key === 'tanah') {
            // Zona Basah (>= 78%)
            out += '<rect x="' + m.l + '" y="' + Y(100).toFixed(1) + '" width="' + iw + '" height="' + (Y(S.wet) - Y(100)).toFixed(1) + '" fill="rgba(56, 189, 248, 0.08)"/>';
            // Zona Normal (65% - 78%)
            out += '<rect x="' + m.l + '" y="' + Y(S.wet).toFixed(1) + '" width="' + iw + '" height="' + (Y(S.dry) - Y(S.wet)).toFixed(1) + '" fill="rgba(16, 185, 129, 0.12)"/>';
            // Zona Kering (<= 65%)
            out += '<rect x="' + m.l + '" y="' + Y(S.dry).toFixed(1) + '" width="' + iw + '" height="' + (Y(0) - Y(S.dry)).toFixed(1) + '" fill="rgba(239, 68, 68, 0.08)"/>';
            // Garis batas & teks
            out += '<line x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + Y(S.wet).toFixed(1) + '" y2="' + Y(S.wet).toFixed(1) + '" stroke="#38bdf8" stroke-dasharray="4,3" stroke-width="1.2" opacity="0.6"/>';
            out += '<text x="' + (w - m.r - 4) + '" y="' + (Y(S.wet) - 4).toFixed(1) + '" fill="#38bdf8" font-size="9.5" text-anchor="end">Batas Basah: ' + S.wet + '%</text>';
            out += '<line x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + Y(S.dry).toFixed(1) + '" y2="' + Y(S.dry).toFixed(1) + '" stroke="#f87171" stroke-dasharray="4,3" stroke-width="1.2" opacity="0.6"/>';
            out += '<text x="' + (w - m.r - 4) + '" y="' + (Y(S.dry) - 4).toFixed(1) + '" fill="#f87171" font-size="9.5" text-anchor="end">Batas Kering: ' + S.dry + '%</text>';
        } else if (o.band) {
            out += '<rect class="band" x="' + m.l + '" y="' + Y(o.band[1]).toFixed(1) + '" width="' + iw + '" height="' + (Y(o.band[0]) - Y(o.band[1])).toFixed(1) + '"/>';
        }
        ticks.forEach(function (tv) {
            var y = Y(tv);
            out += '<line class="gl" x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/>';
            out += '<text x="' + (m.l - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + tv.toFixed(tdec) + '</text>';
        });
        var nx = w < 480 ? 3 : 4;
        for (var k = 0; k < nx; k++) {
            var f = k / (nx - 1), anchor = k === 0 ? 'start' : (k === nx - 1 ? 'end' : 'middle');
            out += '<text x="' + (m.l + f * iw).toFixed(1) + '" y="' + (h - 6) + '" text-anchor="' + anchor + '">' + fmtT(t0 + f * (t1 - t0), true) + '</text>';
        }
        var pts = rows.map(function (r, i) { return [X(r.t), Y(vals[i])]; });
        var d = 'M' + pts.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L');
        var e = pts[pts.length - 1];
        out += '<path class="area" d="' + d + 'L' + e[0].toFixed(1) + ' ' + Y(a) + 'L' + pts[0][0].toFixed(1) + ' ' + Y(a) + 'Z"/><path class="ln" d="' + d + '"/>';
        out += '<line class="guide" y1="' + m.t + '" y2="' + (m.t + ih) + '" visibility="hidden"/><circle class="gdot" r="4.5" visibility="hidden"/>';
        out += '<circle class="ring" cx="' + e[0].toFixed(1) + '" cy="' + e[1].toFixed(1) + '" r="7"/><circle class="end" cx="' + e[0].toFixed(1) + '" cy="' + e[1].toFixed(1) + '" r="4"/>';
        out += '<rect class="hit" x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="none" pointer-events="all"/>';
        host.innerHTML = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Grafik ' + o.label + '">' + out + '</svg>';
        if (roEl) setReadout(roEl, rows[rows.length - 1], o);
        var svg = host.querySelector('svg'), guide = svg.querySelector('.guide'), gdot = svg.querySelector('.gdot'), hit = svg.querySelector('.hit');
        function move(ev) {
            var x = ev.clientX - svg.getBoundingClientRect().left, best = 0, bd = Infinity;
            pts.forEach(function (q, i) { var dd = Math.abs(q[0] - x); if (dd < bd) { bd = dd; best = i; } });
            guide.setAttribute('x1', pts[best][0]); guide.setAttribute('x2', pts[best][0]);
            gdot.setAttribute('cx', pts[best][0]); gdot.setAttribute('cy', pts[best][1]);
            guide.setAttribute('visibility', 'visible'); gdot.setAttribute('visibility', 'visible');
            if (roEl) setReadout(roEl, rows[best], o);
        }
        function leave() { guide.setAttribute('visibility', 'hidden'); gdot.setAttribute('visibility', 'hidden'); if (roEl) setReadout(roEl, rows[rows.length - 1], o); }
        hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move); hit.addEventListener('pointerleave', leave);
    }
    function spark(host, vals, dec, rangeEl) {
        if (host) host.innerHTML = '';
        if (!vals || vals.length < 2) { if (rangeEl) rangeEl.textContent = '—'; return; }
        var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
        if (rangeEl) rangeEl.textContent = 'min ' + num(lo, dec) + ' · maks ' + num(hi, dec);
    }

    /* ================= Pompa ================= */
    function rowOn(r) { return r.pump !== undefined ? r.pump : r.tanah <= S.dry; }
    function pumpStats(rows) {
        var cycles = 0, on = 0, prevOn = false;
        rows.forEach(function (r, i) {
            var d = rowOn(r);
            if (d && !prevOn) cycles++;
            if (i > 0 && prevOn) on += Math.min(r.t - rows[i - 1].t, 5000);
            prevOn = d;
        });
        return { cycles: cycles, on: on };
    }
    function pumpState() {
        var r = last();
        if (!r) return { known: false, on: false, text: 'Belum ada data', src: 'none', detail: 'Menunggu pembacaan sensor.' };
        var device = r.pump !== undefined, src = device ? 'device' : 'inferred';
        var srcTxt = device ? 'Dilaporkan perangkat' : 'Disimpulkan: tanah ' + (rowOn(r) ? 'pada/di bawah' : 'di atas') + ' batas kering ' + S.dry + '%';
        if (mode === 'live' && (Date.now() - r.t) / 1000 > S.rules.off.v)
            return { known: false, on: false, text: 'Tidak diketahui', src: src, detail: 'Perangkat offline; status terakhir tidak bisa dipastikan.', last: rowOn(r) };
        var on = rowOn(r), since = r.t;
        for (var i = hist.length - 2; i >= 0; i--) { if (rowOn(hist[i]) !== on) break; since = hist[i].t; }
        return { known: true, on: on, text: on ? 'Menyala' : 'Mati', src: src, detail: srcTxt, since: since, sinceMs: Date.now() - since };
    }
    function pumpHTML(ps) { return ps.known ? '<span class="pump' + (ps.on ? ' on' : '') + '">' + ps.text + '</span>' : '<span class="pump">' + ps.text + '</span>'; }

    /* ================= Rute ================= */
    var PAGES = [
        { o: 10, id: 'dashboard', name: 'Dashboard', sub: 'Pemantauan sensor realtime', ic: '<path d="M3 12h4l3-8 4 16 3-8h4"/>' },
        { o: 20, id: 'kamera', name: 'Kamera ESP-32 CAM', sub: 'Pantau tanaman langsung dari ESP32-CAM', ic: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>' },
        { o: 30, id: 'cnn', name: 'CNN', sub: 'Analisis gambar daun selada', ic: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6M9 12h6M9 15h4"/>' },
        { o: 40, id: 'lstm', name: 'LSTM', sub: 'Prediksi kematangan tanaman', ic: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/>' },
        { o: 45, id: 'history', name: 'History', sub: 'Riwayat data sensor dan analisis', ic: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5"/>' },
        { o: 50, id: 'pengaturan', name: 'Pengaturan', sub: 'Koneksi, satuan, dan tampilan', ic: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>' }
    ];
    var page = 'dashboard', EXT = {};

    function buildNav() {
        var aiPages = [];
        var aiRendered = false;
        var h = '';
        PAGES.forEach(function (p) {
            if (p.id === 'lstm' || p.id === 'cnn') {
                aiPages.push(p);
            }
        });
        aiPages.sort(function (a, b) { return (a.o || 500) - (b.o || 500); });
        PAGES.forEach(function (p) {
            if (p.id === 'lstm' || p.id === 'cnn') {
                if (aiRendered) return;
                aiRendered = true;
                var subHtml = aiPages.map(function (ap) {
                    return '<a href="#' + ap.id + '" data-p="' + ap.id + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + ap.ic + '</svg><span>' + ap.name + '</span></a>';
                }).join('');
                h += '<div class="nav-group open" id="navAiGroup">' +
                    '<button type="button" class="nav-group-toggle" aria-expanded="true">' +
                        '<span class="nav-group-left"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><circle cx="17.5" cy="17.5" r="3.5"/></svg><span>AI Model (CNN &amp; LSTM)</span></span>' +
                        '<svg class="nav-group-chev" viewBox="0 0 24 24" style="width:14px;height:14px" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>' +
                    '</button>' +
                    '<div class="nav-sub">' + subHtml + '</div>' +
                '</div>';
                return;
            }
            h += '<a href="#' + p.id + '" data-p="' + p.id + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + p.ic + '</svg><span>' + p.name + '</span></a>';
        });
        $('#nav').innerHTML = h;
    }

    var NAVKEY = 'selada-nav-open-v3';
    var mq = window.matchMedia ? window.matchMedia('(max-width: 960px)') : { matches: false };
    function isMobile() { return mq.matches; }
    function setNav(open, remember) {
        document.body.classList.toggle('nav-open', open);
        $('#hamb').setAttribute('aria-expanded', String(open));
        if (remember && !isMobile()) { try { localStorage.setItem(NAVKEY, open ? '1' : '0'); } catch (e) { } }
        requestAnimationFrame(renderAll);
    }
    function initNav() {
        var open = true;
        if (isMobile()) open = false;
        else { try { if (localStorage.getItem(NAVKEY) === '0') open = false; } catch (e) { } }
        setNav(open, false);
        $('#hamb').addEventListener('click', function () {
            var open = !document.body.classList.contains('nav-open');
            setNav(open, true);
        });
        $('#sideclose').addEventListener('click', function () { setNav(false, false); $('#hamb').focus(); });
        $('#scrim').addEventListener('click', function () { setNav(false, false); });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && isMobile() && document.body.classList.contains('nav-open')) { setNav(false, false); $('#hamb').focus(); }
        });
        $('#nav').addEventListener('click', function (e) {
            var gBtn = e.target.closest('.nav-group-toggle');
            if (gBtn) {
                var grp = gBtn.closest('.nav-group');
                if (grp) {
                    var willOpen = !grp.classList.contains('open');
                    grp.classList.toggle('open', willOpen);
                    gBtn.setAttribute('aria-expanded', String(willOpen));
                }
                return;
            }
            if (e.target.closest('a') && isMobile()) setNav(false, false);
        });
        var onMq = function () {
            if (isMobile()) setNav(false, false);
            else { var o = true; try { if (localStorage.getItem(NAVKEY) === '0') o = false; } catch (e) { } setNav(o, false); }
        };
        if (mq.addEventListener) mq.addEventListener('change', onMq);
    }

    function route(forced) {
        var id = typeof forced === 'string' ? forced : (location.hash || '').slice(1);
        if (!PAGES.some(function (p) { return p.id === id; })) id = 'dashboard';
        if (page === 'kamera' && id !== 'kamera') camLeave();
        if (page !== id && EXT[page] && EXT[page].leave) { try { EXT[page].leave(); } catch (e) { console.error(e); } }
        var prevPage = page;
        page = id;
        $$('.page').forEach(function (s) { s.hidden = s.id !== 'p-' + id; });
        var P = PAGES.filter(function (p) { return p.id === id; })[0];
        $('#ptitle').textContent = P.name; $('#psub').textContent = P.sub;
        document.title = P.name + ' · Selada Keriting · Kelompok 2';
        $$('#nav a').forEach(function (a) { if (a.dataset.p === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
        var aiGrp = $('#navAiGroup');
        if (aiGrp) {
            var isAi = (id === 'lstm' || id === 'cnn');
            aiGrp.classList.toggle('has-active', isAi);
            if (isAi) {
                aiGrp.classList.add('open');
                var tg = aiGrp.querySelector('.nav-group-toggle');
                if (tg) tg.setAttribute('aria-expanded', 'true');
            }
        }
        if (id === 'kamera') camEnter();
        if (id === 'pengaturan') fillSettings();
        if (EXT[id] && EXT[id].enter && prevPage !== id) { try { EXT[id].enter(); } catch (e) { console.error(e); } }
        renderAll();
        if (polling && prevPage !== id && typeof sendDeviceHeartbeat === 'function') {
            sendDeviceHeartbeat();
        }
        window.scrollTo(0, 0);
    }

    /* ================= Indonesian Live Clock Widget ================= */
    function updateLiveClock() {
        var now = new Date();
        var days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        var months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        var dName = days[now.getDay()];
        var dNum = String(now.getDate()).padStart(2, '0');
        var mName = months[now.getMonth()];
        var yNum = now.getFullYear();
        var h = String(now.getHours()).padStart(2, '0');
        var m = String(now.getMinutes()).padStart(2, '0');
        var s = String(now.getSeconds()).padStart(2, '0');

        var timeStr = h + '.' + m + '.' + s + ' WIB';
        var dateStr = dName + ', ' + dNum + ' ' + mName + ' ' + yNum;

        var hTime = $('#headerLiveTime'), hDate = $('#headerLiveDate');
        if (hTime) hTime.textContent = timeStr;
        if (hDate) hDate.textContent = dateStr;

        var dbTime = $('#dbClockTime'), dbDate = $('#dbClockDate');
        if (dbTime) dbTime.textContent = timeStr;
        if (dbDate) dbDate.textContent = dateStr;

        var repTs = $('#reportTimestampDisplay');
        if (repTs) repTs.textContent = dateStr + ' pukul ' + h + '.' + m + '.' + s;
    }
    setInterval(updateLiveClock, 1000);
    setTimeout(updateLiveClock, 50);

    /* ================= Render Header ================= */
    function renderHeader() {
        var c = $('#conn'), r = last(), s = 'live', m = r ? 'Langsung dari Firebase' : 'Firebase RTDB Aktif (STANDBY)';
        c.dataset.s = s; $('#connText').textContent = m;
        $('#fresh').textContent = r ? Math.max(0, Math.round((Date.now() - r.t) / 1000)) + ' detik lalu' : 'STANDBY';

        // Update live badge in header: selalu aktif dan terhubung
        var fbBadge = $('#firebaseLiveBadge');
        var fbBadgeText = $('#firebaseBadgeText');
        if (fbBadge && fbBadgeText) {
            fbBadgeText.textContent = r ? 'Firebase RTDB Aktif (Sinkron)' : 'Firebase RTDB Aktif (STANDBY)';
            fbBadge.style.opacity = '1';
        }
    }

    /* ================= Kalender Desember (1–31 Des, termasuk Hari Minggu) ================= */
    var DEC_CAL_DATES = (function () {
        var arr = [];
        for (var d = 1; d <= 31; d++) {
            arr.push('2026-12-' + String(d).padStart(2, '0'));
        }
        return arr; // 31 hari di bulan Desember 2026 (termasuk tgl 1 & Minggu)
    })();

    window.SeladaDecCalendar = {
        EXCLUDED_SUNDAYS: [],
        getDates: function () { return DEC_CAL_DATES.slice(); },
        isValidDate: function (iso) { return DEC_CAL_DATES.indexOf(String(iso || '')) >= 0; },
        nearestValidDate: function (iso) {
            var s = String(iso || '');
            if (DEC_CAL_DATES.indexOf(s) >= 0) return s;
            for (var i = 0; i < DEC_CAL_DATES.length; i++) {
                if (DEC_CAL_DATES[i] >= s) return DEC_CAL_DATES[i];
            }
            return DEC_CAL_DATES[DEC_CAL_DATES.length - 1];
        },
        shiftValidDate: function (iso, delta) {
            var cur = this.nearestValidDate(iso);
            var idx = DEC_CAL_DATES.indexOf(cur);
            if (idx < 0) idx = 0;
            var nextIdx = Math.max(0, Math.min(DEC_CAL_DATES.length - 1, idx + (Number(delta) || 0)));
            return DEC_CAL_DATES[nextIdx];
        },
        fromTimestamp: function (tsMs) {
            var rawIso = fmtTimestamp(tsMs || Date.now()).slice(0, 10);
            return this.nearestValidDate(rawIso);
        },
        formatShort: function (iso) {
            var m = /^\d{4}-12-(\d{2})$/.exec(String(iso || ''));
            return m ? (Number(m[1]) + ' Des') : String(iso || '—');
        },
        formatFull: function (iso) {
            var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
            if (!m) return String(iso || '—');
            var dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
            return dt.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
        }
    };

    /* ================= Render Dashboard ================= */
    var dbSeries = 'tanah';
    var CLOUD_DEC_YEAR = 2026;
    var CLOUD_DATE_KEY = 'selada_cloud_selected_date_v1';
    var CLOUD_DATE_PAGE_SIZE = 7;
    var CLOUD_ROW_PAGE_SIZE = 10;
    var cloudDatePage = null;
    var cloudRowPage = 0;
    var userPickedCloudDate = false;
    var selectedCloudDate = (function () {
        try {
            var saved = localStorage.getItem(CLOUD_DATE_KEY);
            if (window.SeladaDecCalendar.isValidDate(saved)) {
                userPickedCloudDate = true;
                return saved;
            }
        } catch (e) { }
        return '';
    })();

    function getDecDateRangeList() {
        return window.SeladaDecCalendar.getDates();
    }

    function rowDateKeyWib(row) {
        var ts = (row && row.ts) ? String(row.ts) : fmtTimestamp(row && row.t);
        var m = /^(\d{4}-\d{2}-\d{2})/.exec(ts);
        return m ? m[1] : '';
    }

    function isWithinCloudDecRange(dateStr) {
        return window.SeladaDecCalendar.isValidDate(dateStr);
    }

    function fmtDecShort(dateStr) {
        return window.SeladaDecCalendar.formatShort(dateStr);
    }

    function ensureSelectedCloudDate(groupedByDate) {
        var validDates = getDecDateRangeList();
        if (isWithinCloudDecRange(selectedCloudDate)) {
            if (userPickedCloudDate) return selectedCloudDate;
            if (groupedByDate[selectedCloudDate] && groupedByDate[selectedCloudDate].length) return selectedCloudDate;
        }
        for (var i = validDates.length - 1; i >= 0; i--) {
            if (groupedByDate[validDates[i]] && groupedByDate[validDates[i]].length) {
                selectedCloudDate = validDates[i];
                return selectedCloudDate;
            }
        }
        if (isWithinCloudDecRange(selectedCloudDate)) return selectedCloudDate;
        var todayKey = fmtTimestamp(Date.now()).slice(0, 10);
        selectedCloudDate = window.SeladaDecCalendar.nearestValidDate(todayKey);
        return selectedCloudDate;
    }

    function renderCloudDateTabs(groupedByDate, activeDate) {
        var host = $('#cloudDateTabs');
        var infoEl = $('#cloudDateFilterInfo');
        var pageLbl = $('#cloudDatePageLabel');
        var prevBtn = $('#btnCloudDatePrevPage');
        var nextBtn = $('#btnCloudDateNextPage');
        if (!host) return;
        var validDates = getDecDateRangeList();
        var totalPages = Math.max(1, Math.ceil(validDates.length / CLOUD_DATE_PAGE_SIZE));
        if (cloudDatePage === null || cloudDatePage < 0) cloudDatePage = 0;
        if (cloudDatePage >= totalPages) cloudDatePage = totalPages - 1;

        var start = cloudDatePage * CLOUD_DATE_PAGE_SIZE;
        var pageDates = validDates.slice(start, start + CLOUD_DATE_PAGE_SIZE);

        var html = '';
        pageDates.forEach(function (dk) {
            var cnt = (groupedByDate[dk] && groupedByDate[dk].length) || 0;
            var isAct = dk === activeDate;
            var dayNum = Number(dk.slice(-2));
            html += '<button type="button" role="tab" class="cdf-tab' + (isAct ? ' active' : '') + (cnt > 0 ? ' has-data' : '') + '" ' +
                'data-cloud-date="' + dk + '" aria-selected="' + String(isAct) + '" title="' + dayNum + ' Desember 2026 (' + cnt + ' data)">' +
                '<span class="cdf-day">' + dayNum + ' Des</span>' +
                '<span class="cdf-cnt">' + cnt + '</span>' +
                '</button>';
        });
        host.innerHTML = html;
        if (infoEl) {
            var activeCnt = (groupedByDate[activeDate] && groupedByDate[activeDate].length) || 0;
            infoEl.textContent = 'Tanggal ' + fmtDecShort(activeDate) + ' 2026 · ' + activeCnt + ' data';
        }
        if (pageLbl) pageLbl.textContent = (cloudDatePage + 1) + '/' + totalPages;
        if (prevBtn) prevBtn.disabled = cloudDatePage <= 0;
        if (nextBtn) nextBtn.disabled = cloudDatePage >= totalPages - 1;
    }

    var lastCloudChartSig = '';
    var lastCloudChartRows = [];
    var cloudChartHoverIdx = -1;
    var cloudChartPlayback = { playing: true, cursor: -1, lastDate: '' };

    function updateCloudChartPlayhead() {
        var host = $('#cloudHistoryChart');
        var ro = $('#cloudHistoryChartReadout');
        var rows = lastCloudChartRows;
        if (!host || !rows || !rows.length) return;
        var svg = host.querySelector('svg.chc-smooth-svg');
        if (!svg) return;
        var n = rows.length;
        var w = Number(svg.getAttribute('data-w')) || Math.max(host.clientWidth || 680, 320);
        var h = 210, m = { l: 40, r: 16, t: 16, b: 28 };
        var iw = w - m.l - m.r;
        var X = function (idx) { return n === 1 ? (m.l + iw / 2) : (m.l + (idx / (n - 1)) * iw); };
        var idx = cloudChartHoverIdx >= 0 && cloudChartHoverIdx < n
            ? cloudChartHoverIdx
            : (cloudChartPlayback.cursor >= 0 && cloudChartPlayback.cursor < n ? cloudChartPlayback.cursor : n - 1);
        var drawCount = cloudChartHoverIdx >= 0 ? n : (idx + 1);
        var visibleRows = rows.slice(0, drawCount);
        var h = 210, m = { l: 40, r: 16, t: 16, b: 28 };
        var iw = w - m.l - m.r, ih = h - m.t - m.b;
        var Y = function (v) { return m.t + (1 - Math.max(0, Math.min(100, v)) / 100) * ih; };
        var series = [
            { key: 'tanah', color: '#22c55e', get: function (r) { return Number(r.tanah || 0); } },
            { key: 'udara', color: '#38bdf8', get: function (r) { return Number(r.udara || 0); } },
            { key: 'suhu', color: '#f97316', get: function (r) { return Number(tc(r.suhu || 0)); } }
        ];
        series.forEach(function (sr) {
            var pEl = svg.querySelector('path[data-series="' + sr.key + '"]');
            if (pEl) {
                if (visibleRows.length >= 2) {
                    var pts = visibleRows.map(function (r, rIdx) { return { x: X(rIdx), y: Y(sr.get(r)) }; });
                    pEl.setAttribute('d', catmullRomSvgPath(pts, 0.35, m.t, m.t + ih));
                } else {
                    pEl.setAttribute('d', '');
                }
            }
        });
        var ptsGrp = svg.querySelector('g.chc-points');
        if (ptsGrp) {
            var pHtml = '';
            series.forEach(function (sr) {
                visibleRows.forEach(function (r, rIdx) {
                    pHtml += '<circle cx="' + X(rIdx).toFixed(1) + '" cy="' + Y(sr.get(r)).toFixed(1) + '" r="' + (visibleRows.length === 1 ? 4.5 : 3) + '" fill="' + sr.color + '"/>';
                });
            });
            ptsGrp.innerHTML = pHtml;
        }
        var row = rows[idx];
        var guide = svg.querySelector('.chc-guide');
        if (guide) {
            guide.setAttribute('x1', X(idx).toFixed(1));
            guide.setAttribute('x2', X(idx).toFixed(1));
            guide.setAttribute('visibility', 'visible');
        }
        if (ro && row) {
            var ts = row.ts || fmtTimestamp(row.t);
            var isToday = isCloudDateToday(svg.getAttribute('data-date'));
            var modeTag = cloudChartHoverIdx >= 0
                ? ' <small style="color:#38bdf8">(Hover)</small>'
                : (cloudChartPlayback.playing
                    ? ' <small style="color:#4ade80">(▶️ Live 1d/s · ' + (idx + 1) + '/' + n + ')</small>'
                    : ' <small style="color:#facc15">(⏸️ Dijeda · ' + (idx + 1) + '/' + n + ')</small>');
            ro.innerHTML = '<span><b>' + escHtml(ts) + ' WIB</b></span> · ' +
                '<span style="color:#4ade80">Tanah: <b>' + num(row.tanah, 1).replace(/\.0$/, '') + '%</b></span> · ' +
                '<span style="color:#fb923c">Suhu: <b>' + num(tc(row.suhu), 1) + ' ' + tu() + '</b></span> · ' +
                '<span style="color:#38bdf8">Udara: <b>' + num(row.udara, 1).replace(/\.0$/, '') + '%</b></span>' +
                modeTag + (isToday ? '' : ' <small style="color:var(--muted)">· Historis</small>');
        }
    }

    function stepCloudChartPlayback1s() {
        if (cloudChartPlayback.playing && cloudChartHoverIdx < 0) {
            var rows = lastCloudChartRows;
            if (rows && rows.length) {
                if (cloudChartPlayback.cursor < 0 || cloudChartPlayback.cursor >= rows.length - 1) {
                    cloudChartPlayback.cursor = 0;
                } else {
                    cloudChartPlayback.cursor += 1;
                }
                updateCloudChartPlayhead();
            }
        }
        stepAccumChartPlayback1s();
    }

    function isCloudDateToday(dateStr) {
        var todayKey = fmtTimestamp(Date.now()).slice(0, 10);
        return String(dateStr || '') === todayKey;
    }

    function catmullRomSvgPath(pts, tension, yMin, yMax) {
        if (!pts || !pts.length) return '';
        if (pts.length === 1) return 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
        if (pts.length === 2) return 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1) + 'L' + pts[1].x.toFixed(1) + ' ' + pts[1].y.toFixed(1);
        var t = (tension !== undefined) ? tension : 0.38;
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

    function renderCloudHistoryChart(rowsForDate, activeDate) {
        var host = $('#cloudHistoryChart');
        var lbl = $('#cloudHistoryChartDateLabel');
        var ro = $('#cloudHistoryChartReadout');
        var unitEl = $('#cloudChartTempUnit');
        var isToday = isCloudDateToday(activeDate);
        if (lbl) lbl.textContent = fmtDecShort(activeDate) + ' 2026' + (isToday ? ' · Live' : ' · Historis');
        if (unitEl) unitEl.textContent = tu();
        if (!host) return;

        if (!rowsForDate || !rowsForDate.length) {
            lastCloudChartSig = activeDate + '|0';
            lastCloudChartRows = [];
            host.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:160px;color:var(--muted);font-size:12.5px">Belum ada data tersimpan pada tanggal ' + escHtml(fmtDecShort(activeDate)) + ' 2026.</div>';
            if (ro) ro.textContent = 'Tidak ada data untuk tanggal ' + fmtDecShort(activeDate) + ' 2026.';
            return;
        }

        var n = rowsForDate.length;
        var baseW = Math.max(host.clientWidth || 680, 320);
        var w = Math.max(baseW, n > 14 ? n * 38 : baseW), h = 210;
        var lastR = rowsForDate[n - 1];
        var sig = activeDate + '|' + n + '|' + String(lastR.id || lastR.t || '') + '|' + S.unit + '|' + w + '|' + (isToday ? '1' : '0');
        if (sig === lastCloudChartSig && host.querySelector('svg')) {
            return;
        }
        lastCloudChartSig = sig;
        lastCloudChartRows = rowsForDate.slice();

        var m = { l: 40, r: 16, t: 16, b: 28 };
        var iw = w - m.l - m.r, ih = h - m.t - m.b;
        var X = function (idx) { return n === 1 ? (m.l + iw / 2) : (m.l + (idx / (n - 1)) * iw); };
        var Y = function (v) { return m.t + (1 - Math.max(0, Math.min(100, v)) / 100) * ih; };

        var series = [
            { key: 'tanah', color: '#22c55e', get: function (r) { return Number(r.tanah || 0); } },
            { key: 'udara', color: '#38bdf8', get: function (r) { return Number(r.udara || 0); } },
            { key: 'suhu', color: '#f97316', get: function (r) { return Number(tc(r.suhu || 0)); } }
        ];

        var existingSvg = host.querySelector('svg.chc-smooth-svg');
        if (existingSvg && existingSvg.getAttribute('data-date') === String(activeDate) && Number(existingSvg.getAttribute('data-w')) === w) {
            series.forEach(function (sr) {
                var pEl = existingSvg.querySelector('path[data-series="' + sr.key + '"]');
                if (pEl && n >= 2) {
                    var pts = rowsForDate.map(function (r, idx) { return { x: X(idx), y: Y(sr.get(r)) }; });
                    pEl.setAttribute('d', catmullRomSvgPath(pts, 0.35, m.t, m.t + ih));
                }
            });
            var ptsGrp = existingSvg.querySelector('g.chc-points');
            if (ptsGrp) {
                var pHtml = '';
                series.forEach(function (sr) {
                    rowsForDate.forEach(function (r, idx) {
                        pHtml += '<circle cx="' + X(idx).toFixed(1) + '" cy="' + Y(sr.get(r)).toFixed(1) + '" r="' + (n === 1 ? 4.5 : 3) + '" fill="' + sr.color + '"/>';
                    });
                });
                ptsGrp.innerHTML = pHtml;
            }
            var xGrp = existingSvg.querySelector('g.chc-xlabels');
            if (xGrp) {
                var xStep = Math.max(1, Math.floor((n - 1) / Math.max(4, Math.floor(w / 95))));
                var xHtml = '';
                rowsForDate.forEach(function (rw, idx) {
                    if (idx === 0 || idx === n - 1 || (idx % xStep === 0 && n - 1 - idx >= xStep / 2)) {
                        var tPart = String(rw.ts || fmtTimestamp(rw.t)).slice(11, 16);
                        var anc = idx === 0 ? 'start' : (idx === n - 1 ? 'end' : 'middle');
                        xHtml += '<text x="' + X(idx).toFixed(1) + '" y="' + (h - 6) + '" text-anchor="' + anc + '" fill="#94a3b8" font-size="10">' + escHtml(tPart) + '</text>';
                    }
                });
                xGrp.innerHTML = xHtml;
            }
        } else {
            var out = '';
            [0, 25, 50, 75, 100].forEach(function (tk) {
                var y = Y(tk);
                out += '<line x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(255,255,255,0.08)"/>';
                out += '<text x="' + (m.l - 6) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" fill="#94a3b8" font-size="10">' + tk + '</text>';
            });

            var xStep2 = Math.max(1, Math.floor((n - 1) / Math.max(4, Math.floor(w / 95))));
            out += '<g class="chc-xlabels">';
            rowsForDate.forEach(function (rw, idx) {
                if (idx === 0 || idx === n - 1 || (idx % xStep2 === 0 && n - 1 - idx >= xStep2 / 2)) {
                    var tPart2 = String(rw.ts || fmtTimestamp(rw.t)).slice(11, 16);
                    var anc2 = idx === 0 ? 'start' : (idx === n - 1 ? 'end' : 'middle');
                    out += '<text x="' + X(idx).toFixed(1) + '" y="' + (h - 6) + '" text-anchor="' + anc2 + '" fill="#94a3b8" font-size="10">' + escHtml(tPart2) + '</text>';
                }
            });
            out += '</g>';

            series.forEach(function (sr) {
                var pts2 = rowsForDate.map(function (r, idx) { return { x: X(idx), y: Y(sr.get(r)) }; });
                var dPath2 = n >= 2 ? catmullRomSvgPath(pts2, 0.35, m.t, m.t + ih) : '';
                out += '<path data-series="' + sr.key + '" d="' + dPath2 + '" fill="none" stroke="' + sr.color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="transition:all .45s ease"/>';
            });
            out += '<g class="chc-points">';
            series.forEach(function (sr) {
                rowsForDate.forEach(function (r, idx) {
                    out += '<circle cx="' + X(idx).toFixed(1) + '" cy="' + Y(sr.get(r)).toFixed(1) + '" r="' + (n === 1 ? 4.5 : 3) + '" fill="' + sr.color + '" style="transition:cx .4s ease, cy .4s ease"/>';
                });
            });
            out += '</g>';

            out += '<line class="chc-guide" y1="' + m.t + '" y2="' + (m.t + ih) + '" stroke="rgba(255,255,255,0.3)" stroke-dasharray="3,3" visibility="hidden"/>';
            out += '<rect class="chc-hit" x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="none" pointer-events="all"/>';
            host.innerHTML = '<svg class="chc-smooth-svg" data-date="' + escHtml(activeDate) + '" data-w="' + w + '" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" style="display:block;font-family:var(--f-mono)">' + out + '</svg>';
        }

        if (cloudChartPlayback.lastDate !== String(activeDate)) {
            cloudChartPlayback.lastDate = String(activeDate);
            cloudChartPlayback.cursor = 0;
        } else if (cloudChartPlayback.cursor >= rowsForDate.length || cloudChartPlayback.cursor < 0) {
            cloudChartPlayback.cursor = Math.max(0, rowsForDate.length - 1);
        }
        updateCloudChartPlayhead();

        var svg = host.querySelector('svg');
        var guide = svg && svg.querySelector('.chc-guide');
        var hit = svg && svg.querySelector('.chc-hit');
        if (hit && guide && !hit.dataset.bound) {
            hit.dataset.bound = '1';
            var onMove = function (ev) {
                var curRows = lastCloudChartRows;
                var cn = curRows.length;
                if (!cn) return;
                var rect = svg.getBoundingClientRect();
                var px = ev.clientX - rect.left;
                var cX = function (idx) { return cn === 1 ? (m.l + iw / 2) : (m.l + (idx / (cn - 1)) * iw); };
                var best = 0, bestD = Infinity;
                for (var idx = 0; idx < cn; idx++) {
                    var dd = Math.abs(cX(idx) - px);
                    if (dd < bestD) { bestD = dd; best = idx; }
                }
                cloudChartHoverIdx = best;
                updateCloudChartPlayhead();
            };
            var onLeave = function () {
                cloudChartHoverIdx = -1;
                updateCloudChartPlayhead();
            };
            hit.addEventListener('pointermove', onMove);
            hit.addEventListener('pointerdown', onMove);
            hit.addEventListener('pointerleave', onLeave);
        }
    }

    var lastAccumChartSig = '';
    var accumChartState = { cursor: 0, items: [], maxTotal: 10, hoverIdx: -1, initialized: false };
    function updateAccumChartPlayhead() {
        var host = $('#cloudAccumChart');
        var ro = $('#cloudAccumChartReadout');
        var items = accumChartState.items;
        if (!host || !items || !items.length) return;
        var svg = host.querySelector('svg.chc-smooth-svg');
        if (!svg) return;
        var n = items.length;
        var w = Number(svg.getAttribute('data-w')) || Math.max(host.clientWidth || 680, 320);
        var h = 210, m = { l: 48, r: 18, t: 16, b: 28 };
        var iw = w - m.l - m.r, ih = h - m.t - m.b;
        var maxTotal = accumChartState.maxTotal || 10;
        var X = function (idx) { return n <= 1 ? (m.l + iw / 2) : (m.l + (idx / (n - 1)) * iw); };
        var Y = function (v) { return m.t + (1 - Math.max(0, Math.min(maxTotal, v)) / maxTotal) * ih; };

        var idx = accumChartState.hoverIdx >= 0 && accumChartState.hoverIdx < n
            ? accumChartState.hoverIdx
            : Math.max(0, Math.min(n - 1, accumChartState.cursor));
        var drawCount = accumChartState.hoverIdx >= 0 ? n : (idx + 1);
        var visItems = items.slice(0, drawCount);

        var pTotal = svg.querySelector('path[data-accum="total"]');
        var pArea = svg.querySelector('path[data-accum="area"]');
        var pDaily = svg.querySelector('path[data-accum="daily"]');
        if (visItems.length >= 2) {
            var ptsT = visItems.map(function (it, i) { return { x: X(i), y: Y(it.total) }; });
            var ptsD = visItems.map(function (it, i) { return { x: X(i), y: Y(it.daily) }; });
            var dT = catmullRomSvgPath(ptsT, 0.35, m.t, m.t + ih);
            var dD = catmullRomSvgPath(ptsD, 0.35, m.t, m.t + ih);
            if (pTotal) pTotal.setAttribute('d', dT);
            if (pDaily) pDaily.setAttribute('d', dD);
            if (pArea) pArea.setAttribute('d', dT + ' L' + X(visItems.length - 1).toFixed(1) + ' ' + (m.t + ih).toFixed(1) + ' L' + X(0).toFixed(1) + ' ' + (m.t + ih).toFixed(1) + ' Z');
        } else {
            if (pTotal) pTotal.setAttribute('d', '');
            if (pDaily) pDaily.setAttribute('d', '');
            if (pArea) pArea.setAttribute('d', '');
        }
        var ptsGrp = svg.querySelector('g.accum-points');
        if (ptsGrp) {
            var cHtml = '';
            visItems.forEach(function (it, i) {
                cHtml += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(it.total).toFixed(1) + '" r="3.2" fill="#38bdf8"/>';
                cHtml += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(it.daily).toFixed(1) + '" r="2.6" fill="#22c55e"/>';
            });
            ptsGrp.innerHTML = cHtml;
        }
        var guide = svg.querySelector('.accum-guide');
        if (guide) {
            guide.setAttribute('x1', X(idx).toFixed(1));
            guide.setAttribute('x2', X(idx).toFixed(1));
            guide.setAttribute('visibility', 'visible');
        }
        var cur = items[idx];
        if (ro && cur) {
            ro.innerHTML = '<span><b>' + escHtml(cur.label) + ' 2026</b></span> · ' +
                '<span style="color:#22c55e">Harian: <b>' + cur.daily + ' data</b></span> · ' +
                '<span style="color:#38bdf8">Total Akumulasi: <b>' + cur.total + ' data</b></span>' +
                (accumChartState.hoverIdx >= 0 ? ' <small style="color:#38bdf8">(Hover)</small>' : ' <small style="color:#4ade80">(▶️ Live · ' + (idx + 1) + '/' + n + ')</small>');
        }
    }
    function stepAccumChartPlayback1s() {
        if (accumChartState.hoverIdx >= 0) return;
        var items = accumChartState.items;
        if (!items || !items.length) return;
        if (accumChartState.cursor < 0 || accumChartState.cursor >= items.length - 1) {
            accumChartState.cursor = 0;
        } else {
            accumChartState.cursor += 1;
        }
        updateAccumChartPlayhead();
    }
    function renderCloudAccumulationChart(groupedByDate) {
        var host = $('#cloudAccumChart');
        if (!host) return;
        var todayKey = fmtTimestamp(Date.now()).slice(0, 10);
        var validDates = getDecDateRangeList().filter(function (dk) {
            return dk <= todayKey || ((groupedByDate[dk] && groupedByDate[dk].length) || 0) > 0;
        });
        if (!validDates.length) validDates = getDecDateRangeList().slice(0, 12);
        var cum = 0;
        var items = validDates.map(function (dk) {
            var daily = (groupedByDate[dk] && groupedByDate[dk].length) || 0;
            cum += daily;
            return { date: dk, label: fmtDecShort(dk), daily: daily, total: cum };
        });
        var maxTotal = Math.max(10, cum);
        var w = Math.max(host.clientWidth || 680, 320), h = 210;
        var sig = cum + '|' + validDates.length + '|' + w + '|' + (items[items.length - 1] ? items[items.length - 1].daily : 0);
        if (sig === lastAccumChartSig && host.querySelector('svg')) return;
        lastAccumChartSig = sig;
        accumChartState.items = items;
        accumChartState.maxTotal = maxTotal;
        if (!accumChartState.initialized) {
            accumChartState.initialized = true;
            accumChartState.cursor = 0;
        } else if (accumChartState.cursor >= items.length) {
            accumChartState.cursor = Math.max(0, items.length - 1);
        }

        var m = { l: 48, r: 18, t: 16, b: 28 };
        var iw = w - m.l - m.r, ih = h - m.t - m.b;
        var n = items.length;
        var X = function (idx) { return n <= 1 ? (m.l + iw / 2) : (m.l + (idx / (n - 1)) * iw); };
        var Y = function (v) { return m.t + (1 - Math.max(0, Math.min(maxTotal, v)) / maxTotal) * ih; };

        var out = '';
        for (var gi = 0; gi <= 4; gi++) {
            var tv = Math.round((gi / 4) * maxTotal);
            var gy = Y(tv);
            out += '<line x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + gy.toFixed(1) + '" y2="' + gy.toFixed(1) + '" stroke="rgba(255,255,255,0.08)"/>';
            out += '<text x="' + (m.l - 6) + '" y="' + (gy + 3.5).toFixed(1) + '" text-anchor="end" fill="#94a3b8" font-size="10">' + tv + '</text>';
        }
        items.forEach(function (it, idx) {
            if (idx === 0 || idx === n - 1 || idx % 3 === 0) {
                var anc = idx === 0 ? 'start' : (idx === n - 1 ? 'end' : 'middle');
                out += '<text x="' + X(idx).toFixed(1) + '" y="' + (h - 6) + '" text-anchor="' + anc + '" fill="#94a3b8" font-size="10">' + escHtml(it.label) + '</text>';
            }
        });

        out += '<path data-accum="area" d="" fill="rgba(56,189,248,0.12)"/>';
        out += '<path data-accum="total" d="" fill="none" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
        out += '<path data-accum="daily" d="" fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
        out += '<g class="accum-points"></g>';
        out += '<line class="accum-guide" y1="' + m.t + '" y2="' + (m.t + ih) + '" stroke="rgba(255,255,255,0.3)" stroke-dasharray="3,3" visibility="hidden"/>';
        out += '<rect class="accum-hit" x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="none" pointer-events="all"/>';

        host.innerHTML = '<svg class="chc-smooth-svg" data-w="' + w + '" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" style="display:block;font-family:var(--f-mono)">' + out + '</svg>';
        updateAccumChartPlayhead();

        var svg = host.querySelector('svg');
        var hit = svg && svg.querySelector('.accum-hit');
        if (hit) {
            hit.addEventListener('pointermove', function (ev) {
                var rect = svg.getBoundingClientRect();
                var px = ev.clientX - rect.left;
                var best = 0, bestD = Infinity;
                for (var idx = 0; idx < n; idx++) {
                    var dd = Math.abs(X(idx) - px);
                    if (dd < bestD) { bestD = dd; best = idx; }
                }
                accumChartState.hoverIdx = best;
                updateAccumChartPlayhead();
            });
            hit.addEventListener('pointerleave', function () {
                accumChartState.hoverIdx = -1;
                updateAccumChartPlayhead();
            });
        }
    }

    function renderPermanentCloudTable() {
        var capBadge = $('#cloudCapBadge');
        if (capBadge) capBadge.textContent = capturedRows.length + ' Data';
        updateAutoSyncStatusUI();

        var tbody = $('#cloudCapturedBody');
        if (!tbody) return;

        // Kelompokkan seluruh data berdasarkan tanggal (1–31 Desember 2026, termasuk hari Minggu)
        var groupedByDate = {};
        var validDates = getDecDateRangeList();
        validDates.forEach(function (dk) { groupedByDate[dk] = []; });
        capturedRows.forEach(function (row) {
            var dk = rowDateKeyWib(row);
            if (isWithinCloudDecRange(dk)) {
                groupedByDate[dk].push(row);
            }
        });
        Object.keys(groupedByDate).forEach(function (dk) {
            groupedByDate[dk].sort(function (a, b) { return (Number(a.t) || 0) - (Number(b.t) || 0); });
        });

        var activeDate = ensureSelectedCloudDate(groupedByDate);
        var activeDateIdx = validDates.indexOf(activeDate);
        if (cloudDatePage === null) {
            cloudDatePage = activeDateIdx >= 0 ? Math.floor(activeDateIdx / CLOUD_DATE_PAGE_SIZE) : 0;
        }
        renderPermanentCloudTable._manualDatePage = false;

        var ordered = groupedByDate[activeDate] || [];
        var totalRowPages = Math.max(1, Math.ceil(ordered.length / CLOUD_ROW_PAGE_SIZE));
        if (cloudRowPage < 0) cloudRowPage = 0;
        if (cloudRowPage >= totalRowPages) cloudRowPage = totalRowPages - 1;
        var rowStart = cloudRowPage * CLOUD_ROW_PAGE_SIZE;
        var pagedRows = ordered.slice(rowStart, rowStart + CLOUD_ROW_PAGE_SIZE);

        var topId = ordered.length ? String(ordered[ordered.length - 1].id || ordered[ordered.length - 1].ts || '') : '';
        var sig = capturedRows.length + '|' + activeDate + '|' + cloudDatePage + '|' + cloudRowPage + '|' + ordered.length + '|' + topId + '|' + S.unit + '|' + S.dry + '|' + S.wet + '|' + S.plantDate + '|' + (S.harvestDay || 42) + '|' + (isAccount2() ? 'a2' : 'a1');
        if (sig === lastRenderedCloudSig && tbody.children.length > 0 && !pendingCloudScrollBottom) {
            return;
        }
        lastRenderedCloudSig = sig;

        renderCloudDateTabs(groupedByDate, activeDate);
        renderCloudHistoryChart(ordered, activeDate);
        renderCloudAccumulationChart(groupedByDate);
        if (capBadge) capBadge.textContent = ordered.length + ' / ' + capturedRows.length + ' Data';

        var rowInfoEl = $('#cloudRowPageInfo');
        var rowPageLbl = $('#cloudRowPageLabel');
        var rowPrevBtn = $('#btnCloudRowPrev');
        var rowNextBtn = $('#btnCloudRowNext');
        if (rowInfoEl) {
            rowInfoEl.textContent = ordered.length
                ? ('Menampilkan ' + (rowStart + 1) + '–' + (rowStart + pagedRows.length) + ' dari ' + ordered.length + ' data (' + fmtDecShort(activeDate) + ')')
                : ('Menampilkan 0 data (' + fmtDecShort(activeDate) + ')');
        }
        if (rowPageLbl) rowPageLbl.textContent = 'Hal ' + (cloudRowPage + 1) + '/' + totalRowPages;
        if (rowPrevBtn) rowPrevBtn.disabled = cloudRowPage <= 0;
        if (rowNextBtn) rowNextBtn.disabled = cloudRowPage >= totalRowPages - 1;

        if (!ordered.length) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--muted);font-size:12.5px">' +
                'Belum ada data tersimpan pada tanggal <b>' + escHtml(fmtDecShort(activeDate)) + ' 2026</b>. Pilih tanggal lain (1–31 Des) atau klik <b>"Ambil Sekarang"</b>.</td></tr>';
            return;
        }

        var html = '';
        pagedRows.forEach(function (row, i) {
            var rz = zone(row.tanah);
            var pBadge = row.pump ? '<span class="pill" style="--z:var(--dry)">Menyala</span>' : '<span class="pill" style="--z:var(--ok)">Mati</span>';
            var ts = row.ts || fmtTimestamp(row.t);
            var calcH = calcHst(row.t);
            var hstVal = (Number(row.hst) > 0 && !(Number(row.hst) <= 10 && calcH >= 11)) ? Number(row.hst) : calcH;
            var rowNo = rowStart + i + 1;
            var isFresh = lastHighlightedRowId && String(row.id) === String(lastHighlightedRowId);

            html += '<tr' + (isFresh ? ' class="cloud-row-fresh"' : '') + '>' +
                '<td style="font-family:var(--f-mono);color:var(--muted)">' + rowNo + '</td>' +
                '<td style="font-family:var(--f-mono);white-space:nowrap">' + escHtml(ts) + ' <small style="color:var(--muted);font-size:10px">WIB</small></td>' +
                '<td><span class="hst-badge">' + hstVal + ' HST</span></td>' +
                '<td><b>' + num(row.tanah, 1).replace(/\.0$/, '') + ' %</b> ' + pillHTML(rz) + '</td>' +
                '<td style="font-family:var(--f-mono)">' + num(tc(row.suhu), 1) + ' ' + tu() + '</td>' +
                '<td style="font-family:var(--f-mono)">' + num(row.udara, 1).replace(/\.0$/, '') + ' %</td>' +
                '<td>' + pBadge + '</td>' +
                '<td style="text-align:center;white-space:nowrap">' +
                (isAccount2() ? '<button type="button" class="btn-row-edit admin2-only" data-edit-cap="' + String(row.id).replace(/"/g, '&quot;') + '" style="margin-right:4px;background:rgba(56,189,248,0.14);border:1px solid rgba(56,189,248,0.45);color:#7dd3fc;border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer">✏️ Edit</button>' : '') +
                '<button type="button" class="btn-row-del" data-del-cap="' + String(row.id).replace(/"/g, '&quot;') + '">🗑️ Hapus</button></td>' +
                '</tr>';
        });
        tbody.innerHTML = html;

        if (pendingCloudScrollBottom) {
            pendingCloudScrollBottom = false;
            var wrap = $('#cloudCapturedTableWrap');
            if (wrap) {
                requestAnimationFrame(function () {
                    wrap.scrollTop = wrap.scrollHeight;
                });
            }
        }
    }

    function renderRecentCapturedLog() {
        var dbTbody = $('#dbRecentTableBody');
        if (!dbTbody) return;
        if (!capturedRows.length) {
            dbTbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--muted);font-size:12px">' +
                'Belum ada data asli yang dikumpulkan. Klik tombol <b>"Ambil Sekarang"</b> pada tabel Pengambilan Data Asli Permanen Cloud di atas.</td></tr>';
            return;
        }
        var recentRows = capturedRows.slice(0, 10);
        var hRows = '';
        recentRows.forEach(function (row) {
            var rz = zone(row.tanah);
            var pumpBadge = row.pump ? '<span class="pill" style="--z:var(--dry)">Menyala</span>' : '<span class="pill" style="--z:var(--ok)">Mati</span>';
            var dt = new Date(row.t);
            var ts = dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) + ' ' + fmtT(row.t);
            var calcH = calcHst(row.t);
            var hstVal = (Number(row.hst) > 0 && !(Number(row.hst) <= 10 && calcH >= 11)) ? Number(row.hst) : calcH;
            var stg = stageForHst(hstVal);
            var lstmLabel = (row.lstm && String(row.lstm).toLowerCase().indexOf('benih') !== 0)
                ? row.lstm
                : (stg.name + ' (' + hstVal + ' HST · ' + stg.pct + '%)');
            hRows += '<tr>' +
                '<td style="font-family:var(--f-mono)">' + ts + '</td>' +
                '<td><b>' + num(row.tanah, 0) + ' %</b> ' + pillHTML(rz) + '</td>' +
                '<td>' + num(tc(row.suhu), 1) + ' ' + tu() + '</td>' +
                '<td>' + num(row.udara, 0) + ' %</td>' +
                '<td>' + pumpBadge + '</td>' +
                '<td><span class="pill" style="--z:var(' + stg.color + ')">' + lstmLabel + '</span></td>' +
                '</tr>';
        });
        dbTbody.innerHTML = hRows;
    }

    function renderDashboard() {
        renderPermanentCloudTable();
        renderRecentCapturedLog();

        var autoHst = calcHst(Date.now());
        var autoStg = stageForHst(autoHst);
        var targetHST = S.harvestDay || 42;
        if ($('#dbAgeHstVal')) $('#dbAgeHstVal').textContent = autoHst + ' HST';
        if ($('#dbAgeTargetVal')) $('#dbAgeTargetVal').textContent = targetHST;
        if ($('#dbAgeStagePill')) {
            $('#dbAgeStagePill').textContent = autoStg.name;
            $('#dbAgeStagePill').style.setProperty('--z', 'var(' + autoStg.color + ')');
        }
        if ($('#dbAgeProgressFill')) $('#dbAgeProgressFill').style.width = autoStg.pct + '%';
        if ($('#dbAgePctText')) $('#dbAgePctText').textContent = autoStg.pct + '% Menuju Panen';

        var r = last();
        if (!r) {

            $('#dbSoil').textContent = '0 %';
            $('#dbSoilStatus').textContent = 'STANDBY (0%)';
            $('#dbTemp').textContent = '0.0 ' + tu();
            $('#dbTempStatus').textContent = 'STANDBY';
            $('#dbHum').textContent = '0 %';
            $('#dbHumStatus').textContent = 'STANDBY (0%)';

            if ($('#dbSoilConditionText')) {
                $('#dbSoilConditionText').textContent = 'STANDBY';
                $('#dbSoilConditionText').style.color = 'var(--muted)';
            }
            if ($('#dbSoilConditionDesc')) $('#dbSoilConditionDesc').textContent = 'Menunggu pembacaan alat ESP32';
            if ($('#dbSoilConditionBadge')) {
                $('#dbSoilConditionBadge').textContent = 'Tanah: STANDBY';
                $('#dbSoilConditionBadge').style.setProperty('--z', 'var(--muted)');
            }

            $('#dbPump').innerHTML = '<span class="pump">STANDBY (OFF)</span>';
            $('#dbPumpSince').textContent = 'STANDBY';

            $('#dbSoilBig').textContent = '0';
            var soilPill = $('#dbSoilPill');
            if (soilPill) {
                soilPill.textContent = 'STANDBY (0%)';
                soilPill.style.setProperty('--z', 'var(--muted)');
            }
            $('#dbSoilHint').textContent = 'Firebase RTDB Aktif (STANDBY). Menunggu pembacaan sensor ESP32.';

            $('#dbTempBig').textContent = '0.0';
            $('#dbTempU').textContent = tu();
            $('#dbHumBig').textContent = '0';

            var emptyMsg = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:120px;color:var(--muted);gap:8px;font-size:12px;text-align:center;padding:12px">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="width:26px;height:26px;opacity:0.6"><path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/></svg>' +
                '<span>Firebase RTDB Aktif (STANDBY) • Menunggu data sensor asli dari ESP32…</span></div>';

            if ($('#dbChSoil')) $('#dbChSoil').innerHTML = emptyMsg;
            if ($('#dbChTemp')) $('#dbChTemp').innerHTML = emptyMsg;
            if ($('#dbChHum'))  $('#dbChHum').innerHTML = emptyMsg;
            if ($('#dbChMain')) $('#dbChMain').innerHTML = emptyMsg;

            $('#dbPumpState').innerHTML = '<span class="pump">STANDBY (OFF)</span>';
            $('#dbPumpSinceDetail').textContent = 'STANDBY';
            $('#dbPumpDetail').textContent = 'Menunggu pembacaan sensor pertama dari alat ESP32.';

            $('#dbSysSrc').textContent = 'Firebase RTDB (STANDBY)';
            $('#dbSysLast').textContent = 'STANDBY';
            $('#dbSysCount').textContent = capturedRows.length + ' data permanen';
            $('#dbSysCycles').textContent = '0 kali';
            $('#dbSysOn').textContent = '0s';
            return;
        }

        var z = zone(r.tanah);
        var zColor = 'var(' + ZN[z].v + ')';

        // Umur Tanaman & Tahap Kematangan otomatis berdasar Tanggal Tanam di Pengaturan (Bibit mulai 11 HST)
        var hst = calcHst(Date.now());
        var stg = stageForHst(hst);
        var targetHST = S.harvestDay || 42;
        var matPct = stg.pct;
        var stageName = stg.name;
        var stageColor = stg.color;

        if ($('#dbAgeHstVal')) $('#dbAgeHstVal').textContent = hst + ' HST';
        if ($('#dbAgeTargetVal')) $('#dbAgeTargetVal').textContent = targetHST;
        if ($('#dbAgeStagePill')) {
            $('#dbAgeStagePill').textContent = stageName;
            $('#dbAgeStagePill').style.setProperty('--z', 'var(' + stageColor + ')');
        }
        if ($('#dbAgeProgressFill')) $('#dbAgeProgressFill').style.width = matPct + '%';
        if ($('#dbAgePctText')) $('#dbAgePctText').textContent = matPct + '% Menuju Panen';

        // Status strip
        $('#dbSoil').textContent = num(r.tanah, 0) + ' %';
        $('#dbSoilStatus').textContent = ZN[z].name;
        $('#dbTemp').textContent = num(tc(r.suhu), 1) + ' ' + tu();
        $('#dbTempStatus').textContent = r.suhu > 32 ? 'Suhu tinggi' : (r.suhu < 15 ? 'Suhu rendah' : 'Normal');
        $('#dbHum').textContent = num(r.udara, 0) + ' %';
        $('#dbHumStatus').textContent = r.udara < 60 ? 'Udara kering' : 'Normal';

        var sVal = Number(r.tanah);
        var sCondText = 'Normal', sCondColor = '#22c55e', sCondDesc = '65%–78% (Pompa OFF)', sBadgeZ = '--ok';
        if (sVal < 65) {
            sCondText = 'Kering'; sCondColor = '#ef4444'; sCondDesc = '< 65% (Pompa Air ON)'; sBadgeZ = '--bad';
        } else if (sVal > 78) {
            sCondText = 'Basah'; sCondColor = '#38bdf8'; sCondDesc = '> 78% (Lembab Tinggi)'; sBadgeZ = '--wet';
        }
        if ($('#dbSoilConditionText')) { $('#dbSoilConditionText').textContent = sCondText; $('#dbSoilConditionText').style.color = sCondColor; }
        if ($('#dbSoilConditionDesc')) $('#dbSoilConditionDesc').textContent = sCondDesc;
        if ($('#dbSoilConditionBadge')) {
            $('#dbSoilConditionBadge').textContent = 'Tanah: ' + sCondText;
            $('#dbSoilConditionBadge').style.setProperty('--z', 'var(' + sBadgeZ + ')');
        }

        var ps = pumpState();
        $('#dbPump').innerHTML = pumpHTML(ps);
        $('#dbPumpSince').textContent = ps.known ? (ps.on ? 'Menyala' : 'Mati') : 'Tidak diketahui';

        // Cards
        $('#dbSoilBig').textContent = num(r.tanah, 0);
        var soilPill = $('#dbSoilPill');
        soilPill.textContent = ZN[z].name;
        soilPill.style.setProperty('--z', zColor);
        $('#dbSoilHint').textContent = hint(z);

        $('#dbTempBig').textContent = num(tc(r.suhu), 1);
        $('#dbTempU').textContent = tu();
        $('#dbHumBig').textContent = num(r.udara, 0);

        var w60 = win(60);
        spark($('#dbTempSpark'), w60.map(function (x) { return tc(x.suhu); }), 1, $('#dbTempRange'));
        spark($('#dbHumSpark'), w60.map(function (x) { return x.udara; }), 0, $('#dbHumRange'));

        var thLegend = $('#dbSoilThresholdLegend');
        if (thLegend) thLegend.style.display = dbSeries === 'tanah' ? 'flex' : 'none';

        lineChart($('#dbChSoil'), w60, cfg('tanah'));
        lineChart($('#dbChTemp'), w60, cfg('suhu'));
        lineChart($('#dbChHum'), w60, cfg('udara'));

        $('#dbPumpState').innerHTML = pumpHTML(ps);
        $('#dbPumpSinceDetail').textContent = ps.known ? (ps.on ? 'Menyala sejak ' : 'Mati sejak ') + fmtT(ps.since) + ' (' + dur(ps.sinceMs) + ')' : '—';
        $('#dbPumpDetail').textContent = ps.detail;

        $('#dbSysSrc').textContent = 'Firebase RTDB (Live)';
        $('#dbSysLast').textContent = fmtT(r.t);
        $('#dbSysCount').textContent = capturedRows.length + ' data permanen';
        var pst = pumpStats(hist);
        $('#dbSysCycles').textContent = pst.cycles + ' kali';
        $('#dbSysOn').textContent = dur(pst.on);
    }

    /* ================= Render All ================= */
    function renderAll() {
        renderHeader();
        if (page === 'dashboard') renderDashboard();
        else if (EXT[page] && EXT[page].render) { try { EXT[page].render(); } catch (e) { console.error(e); } }
    }

    /* ================= Kamera ================= */
    function isLocalBrowserOrigin() {
        if (location.protocol === 'file:') return true;
        var h = (location.hostname || '').toLowerCase();
        return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || /\.local$/i.test(h) ||
            /^192\.168\./.test(h) || /^10\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
    }
    var cam = {
        mode: 'stream', interval: 3000, run: false, want: false, timer: 0, lastFrame: null,
        retry: 0, pre: null, watch: 0, live: false,
        proxyOk: (location.protocol !== 'file:' && isLocalBrowserOrigin()) ? true : null,
        proxyCheckedAt: 0, firebaseIp: ''
    };
    var camimg = $('#camimg'), camstate = $('#camstate');
    var CAMICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
    function camMsg(title, text) {
        camstate.hidden = false;
        camstate.innerHTML = CAMICON + '<b></b><p></p>';
        camstate.querySelector('b').textContent = title; camstate.querySelector('p').textContent = text;
    }
    function camSetAutoStatus(state, text) {
        var dot = $('#camAutoDot'), msg = $('#camAutoMsg');
        if (dot) dot.setAttribute('data-s', state || 'idle');
        if (msg && text) msg.textContent = text;
    }
    function camIdle() {
        camMsg('Kamera belum terhubung', 'Masukkan IP kamera lalu klik Hubungkan. Koneksi langsung masuk tanpa percobaan dan tanpa perlu restart ESP32-CAM.');
    }
    function cleanIp(v) { return String(v || '').trim().replace(/^https?:\/\//i, '').replace(/[\/?#].*$/, ''); }
    function portalHost() { return S.portalIp || '192.168.4.2'; }
    function camApiBase() {
        if (window.SeladaAPI && typeof window.SeladaAPI.base === 'function') return window.SeladaAPI.base();
        return location.protocol === 'file:' ? 'http://localhost:5000' : '';
    }
    async function checkLocalBackend(force) {
        var now = Date.now();
        if (!force && cam.proxyOk !== null && (now - cam.proxyCheckedAt) < 30000) return cam.proxyOk;
        var base = camApiBase();
        if (!base && !isLocalBrowserOrigin()) { cam.proxyOk = false; cam.proxyCheckedAt = now; return false; }
        var ctrl = new AbortController(), to = setTimeout(function () { ctrl.abort(); }, 1500);
        try {
            var res = await fetch(base + '/api/health', { signal: ctrl.signal, cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var j = await res.json();
            cam.proxyOk = !!(j && j.local !== false);
        } catch (e) {
            cam.proxyOk = false;
        } finally {
            clearTimeout(to);
            cam.proxyCheckedAt = Date.now();
        }
        return cam.proxyOk;
    }
    function updatePortalLink() {
        var p = $('#portal');
        if (p) {
            p.href = 'http://' + portalHost() + '/';
            p.textContent = 'Buka Portal Kamera (' + portalHost() + ')';
            p.hidden = false;
        }
        var dp = $('#camDevicePortal');
        if (dp) {
            if (S.camIp && S.camIp !== portalHost()) {
                dp.href = 'http://' + S.camIp + '/';
                dp.textContent = 'Buka Web Kamera (' + S.camIp + ')';
                dp.hidden = false;
            } else {
                dp.hidden = true;
            }
        }
    }
    function camUrl(path) {
        if (cam.proxyOk) {
            var base = camApiBase();
            if (path.indexOf('/stream') === 0) return base + '/api/camera/stream?ip=' + encodeURIComponent(S.camIp) + '&t=' + Date.now();
            return base + '/api/camera/snapshot?ip=' + encodeURIComponent(S.camIp) + '&t=' + Date.now();
        }
        return 'http://' + S.camIp + path + (path.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now();
    }
    function camOk() {
        camimg.hidden = false; camstate.hidden = true; $('#livebadge').hidden = false;
        camSetAutoStatus('ok', 'Terhubung langsung ke ' + S.camIp + (cam.mode === 'foto' ? ' (Foto berkala)' : ' (Video live)'));
    }
    function camDisconnectBackend(ip, immediate) {
        var target = ip || S.camIp;
        if (!target || !cam.proxyOk) return;
        var url = camApiBase() + '/api/camera/disconnect?ip=' + encodeURIComponent(target) + '&now=' + (immediate ? '1' : '0');
        try {
            if (navigator.sendBeacon) { navigator.sendBeacon(url); return; }
        } catch (e) { }
        try { fetch(url, { method: 'POST', keepalive: true, cache: 'no-store' }).catch(function () { }); } catch (e2) { }
    }
    function camStop(notifyBackend, immediate) {
        cam.run = false; cam.live = false;
        clearTimeout(cam.timer); clearTimeout(cam.watch);
        if (cam.pre) { cam.pre.onload = null; cam.pre.onerror = null; try { cam.pre.src = 'about:blank'; } catch (e) { } cam.pre = null; }
        camimg.onload = null; camimg.onerror = null;
        try { camimg.src = 'about:blank'; } catch (e) { }
        camimg.removeAttribute('src');
        camimg.hidden = true; $('#livebadge').hidden = true;
        if (notifyBackend) camDisconnectBackend(S.camIp, !!immediate);
    }
    function camFail() {
        if (!cam.run) return;
        camStop(true, true);
        if (!autoSync.enabled) {
            camSetAutoStatus('idle', 'Auto-Sync OFF — retry otomatis kamera dihentikan.');
            camIdle();
            return;
        }
        cam.run = true;
        cam.retry++;
        camSetAutoStatus('scanning', 'Menunggu kamera ' + S.camIp + ' di WiFi lokal…');
        camMsg('Menunggu respon ' + S.camIp + '…', location.protocol === 'https:' && !cam.proxyOk
            ? 'Halaman https tidak bisa memuat kamera http langsung. Buka lewat server lokal http://localhost:5000.'
            : 'Pastikan terhubung di jaringan WiFi lokal yang sama; kamera akan langsung masuk begitu merespons tanpa perlu reset alat.');
        cam.timer = setTimeout(function () {
            if (cam.run && autoSync.enabled) camLoad();
        }, 2500);
    }
    function camNextPhoto() {
        if (!cam.run) return;
        if (!autoSync.enabled) {
            camStop(true, false);
            camSetAutoStatus('idle', 'Auto-Sync OFF — foto berkala dihentikan.');
            camIdle();
            return;
        }
        var im = new Image(); cam.pre = im;
        im.decoding = 'async';
        im.onload = function () {
            if (!cam.run || cam.pre !== im) return;
            camimg.src = im.src; cam.retry = 0; cam.live = true; camOk();
            if (autoSync.enabled) {
                cam.timer = setTimeout(camNextPhoto, cam.interval);
            }
        };
        im.onerror = camFail;
        im.src = camUrl('/capture');
    }
    function camLoad() {
        if (!cam.run || !S.camIp) return;
        clearTimeout(cam.watch);

        if (cam.mode !== 'stream') {
            camimg.onerror = null; camimg.onload = null;
            camNextPhoto();
            return;
        }

        // Langsung masuk ke stream tanpa probe/percobaan pendahuluan
        camimg.onerror = camFail;
        cam.live = false;
        camimg.onload = function () {
            clearTimeout(cam.watch);
            cam.live = true; cam.retry = 0;
            camOk();
        };
        camimg.decoding = 'async';
        camimg.src = camUrl('/stream');
        cam.watch = setTimeout(function () {
            if (cam.run && !cam.live) camFail();
        }, 6500);
    }
    function camStart() {
        if (!S.camIp) { camIdle(); return; }
        camStop(false, false);
        cam.run = true; cam.want = true; cam.retry = 0; cam.live = false;
        camSetAutoStatus('scanning', 'Masuk langsung ke ' + S.camIp + '…');
        camMsg('Menghubungkan ke ' + S.camIp + '…', 'Membuka tampilan kamera secara langsung.');
        $('#camOff').hidden = false; updatePortalLink();
        camLoad();
    }
    function syncCamConfigToCloud() {
        try {
            var root = firebaseRtdbRoot();
            if (!root || fbQuotaLimitedUntil > Date.now()) return;
            fetch(root + '/kelompok6_camera_config.json', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ camIp: S.camIp || '', portalIp: S.portalIp || '192.168.4.2', updatedAt: Date.now() })
            }).catch(function () { });
        } catch (e) { }
    }
    async function syncCamConfigFromCloud() {
        try {
            var root = firebaseRtdbRoot();
            if (!root || fbQuotaLimitedUntil > Date.now()) return;
            var res = await fetch(root + '/kelompok6_camera_config.json', { cache: 'no-store' });
            if (!res.ok) return;
            var d = await res.json();
            if (d && typeof d === 'object') {
                var changed = false;
                if (d.camIp && cleanIp(d.camIp) && cleanIp(d.camIp) !== S.camIp) {
                    S.camIp = cleanIp(d.camIp);
                    changed = true;
                }
                if (d.portalIp && cleanIp(d.portalIp) && cleanIp(d.portalIp) !== S.portalIp) {
                    S.portalIp = cleanIp(d.portalIp);
                    changed = true;
                }
                if (changed) {
                    save();
                    if ($('#camip')) $('#camip').value = S.camIp || '';
                    if ($('#portalip')) $('#portalip').value = S.portalIp || '';
                    if ($('#setCamIp')) $('#setCamIp').value = S.camIp || '';
                    updatePortalLink();
                }
            }
        } catch (e) { }
    }
    function camEnter() {
        measureView();
        if ($('#camip')) $('#camip').value = S.camIp || '';
        if ($('#portalip')) $('#portalip').value = S.portalIp || '';
        updatePortalLink();
        if (S.camIp && !cam.run && cam.want !== false) camStart();
        else if (!cam.run) camIdle();
        renderGallery();
    }
    function camLeave() {
        exitFull();
        try {
            if (!camimg.hidden && camimg.naturalWidth) {
                var c = document.createElement('canvas'); c.width = camimg.naturalWidth; c.height = camimg.naturalHeight;
                c.getContext('2d').drawImage(camimg, 0, 0); cam.lastFrame = { c: c, t: Date.now() };
            }
        } catch (e) { }
        camStop(true, false);
    }
    var GAL_KEY = 'selada_cam_gallery_v1';
    var gallery = (function () {
        try {
            var raw = localStorage.getItem(GAL_KEY);
            if (raw) {
                var arr = JSON.parse(raw);
                if (Array.isArray(arr)) return arr.filter(function (x) { return x && x.dataUrl; });
            }
        } catch (e) { }
        return [];
    })();
    function saveGallery() {
        try { localStorage.setItem(GAL_KEY, JSON.stringify(gallery.slice(0, 24))); } catch (e) { }
    }

    var camZoomState = { z: 1, x: 0, y: 0, idx: -1 };
    function applyCamZoomModal() {
        var img = $('#camZoomImg'), pct = $('#camZoomPct');
        if (img) img.style.transform = 'translate3d(' + camZoomState.x.toFixed(1) + 'px,' + camZoomState.y.toFixed(1) + 'px,0) scale(' + camZoomState.z + ')';
        if (pct) pct.textContent = Math.round(camZoomState.z * 100) + '%';
    }
    function openCamZoom(idx) {
        var it = gallery[idx];
        if (!it) return;
        camZoomState = { z: 1, x: 0, y: 0, idx: idx };
        var modal = $('#camZoomModal'), img = $('#camZoomImg'), title = $('#camZoomTitle');
        if (img) img.src = it.dataUrl;
        if (title) title.textContent = (it.name || 'selada_cam.jpeg') + ' · ' + fmtT(it.t);
        applyCamZoomModal();
        if (modal) modal.hidden = false;
    }
    function closeCamZoom() {
        var modal = $('#camZoomModal');
        if (modal) modal.hidden = true;
    }
    async function saveJpegToFileManager(dataUrl, suggestedName) {
        var fname = suggestedName || ('selada_cam_' + Date.now() + '.jpeg');
        try {
            var res = await fetch(dataUrl);
            var blob = await res.blob();
            if (window.showSaveFilePicker) {
                try {
                    var handle = await window.showSaveFilePicker({
                        suggestedName: fname,
                        types: [{ description: 'JPEG Image (.jpeg)', accept: { 'image/jpeg': ['.jpeg', '.jpg'] } }]
                    });
                    var writable = await handle.createWritable();
                    await writable.write(blob);
                    await writable.close();
                    toast('Gambar tersimpan ke File Manager: ' + fname);
                    return true;
                } catch (pickerErr) {
                    if (pickerErr && pickerErr.name === 'AbortError') {
                        toast('Penyimpanan dibatalkan, foto tetap masuk ke Galeri sesi ini.');
                        return false;
                    }
                }
            }
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url; a.download = fname;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
            toast('Gambar (.jpeg) diunduh ke File Manager: ' + fname);
            return true;
        } catch (e) {
            toast('Gagal menyimpan file .jpeg.');
            return false;
        }
    }

    function renderGallery() {
        var g = $('#gallery');
        if (!g) return;
        g.innerHTML = '';
        gallery.forEach(function (it, i) {
            var f = document.createElement('figure');
            var im = document.createElement('img');
            im.src = it.dataUrl;
            im.alt = it.name || 'Foto kamera selada';
            im.title = 'Klik untuk perbesar gambar';
            im.addEventListener('click', function () { openCamZoom(i); });
            f.appendChild(im);

            var cap = document.createElement('figcaption');
            var sp = document.createElement('span');
            sp.textContent = fmtT(it.t);
            cap.appendChild(sp);
            f.appendChild(cap);

            var acts = document.createElement('div');
            acts.className = 'gal-actions';

            var bZoom = document.createElement('button');
            bZoom.className = 'btn ghost small';
            bZoom.type = 'button';
            bZoom.textContent = '🔍 Perbesar';
            bZoom.addEventListener('click', function () { openCamZoom(i); });

            var bSave = document.createElement('button');
            bSave.className = 'btn ghost small';
            bSave.type = 'button';
            bSave.textContent = '💾 .jpeg';
            bSave.addEventListener('click', function () { saveJpegToFileManager(it.dataUrl, it.name); });

            var bDel = document.createElement('button');
            bDel.className = 'btn-row-del';
            bDel.type = 'button';
            bDel.textContent = 'Hapus';
            bDel.addEventListener('click', function () {
                gallery.splice(i, 1);
                saveGallery();
                renderGallery();
                toast('1 gambar dihapus dari galeri.');
            });

            acts.appendChild(bZoom);
            acts.appendChild(bSave);
            acts.appendChild(bDel);
            f.appendChild(acts);
            g.appendChild(f);
        });
        if ($('#galEmpty')) $('#galEmpty').hidden = gallery.length > 0;
        if ($('#galClear')) $('#galClear').hidden = gallery.length === 0;
    }
    var V = { z: 1, x: 0, y: 0 };
    function isFull() { var v = $('#camview'); return document.fullscreenElement === v || v.classList.contains('pseudo-full'); }
    var viewW = 0, viewH = 0, viewQ = 0;
    function measureView() { var v = $('#camview'); viewW = v.clientWidth; viewH = v.clientHeight; }
    function clampPan() { var mx = (V.z - 1) * viewW / 2, my = (V.z - 1) * viewH / 2; V.x = Math.max(-mx, Math.min(mx, V.x)); V.y = Math.max(-my, Math.min(my, V.y)); }
    function applyView() {
        if (viewQ) return;
        viewQ = requestAnimationFrame(function () {
            viewQ = 0;
            if (!viewW) measureView();
            clampPan();
            var br = $('#vBr').value, ct = $('#vCt').value;
            var sat = $('#vSat') ? $('#vSat').value : '100';
            var sharp = $('#vSharp') ? Number($('#vSharp').value) : 0;
            var mat = $('#camSharpenMatrix');
            if (mat) {
                if (sharp > 0) {
                    var k = (sharp / 100) * 1.4;
                    var cVal = (1 + 4 * k).toFixed(2);
                    var edge = (-k).toFixed(2);
                    mat.setAttribute('kernelMatrix', '0 ' + edge + ' 0 ' + edge + ' ' + cVal + ' ' + edge + ' 0 ' + edge + ' 0');
                } else {
                    mat.setAttribute('kernelMatrix', '0 0 0 0 1 0 0 0 0');
                }
            }
            var flt = [];
            if (br !== '100') flt.push('brightness(' + br + '%)');
            if (ct !== '100') flt.push('contrast(' + ct + '%)');
            if (sat !== '100') flt.push('saturate(' + sat + '%)');
            if (sharp > 0) flt.push('url(#camSharpenFilter)');
            camimg.style.filter = flt.join(' ');
            camimg.style.transform = 'translate3d(' + V.x.toFixed(1) + 'px,' + V.y.toFixed(1) + 'px,0) scale(' + V.z + ')' + ($('#vMir').checked ? ' scaleX(-1)' : '') + ($('#vRot').checked ? ' rotate(180deg)' : '');
            $('#zLvl').textContent = Math.round(V.z * 100) + '%';
            $('#vZm').value = Math.round(V.z * 100);
            $('#camview').classList.toggle('zoomed', V.z > 1);
        });
    }
    function zoomTo(nz, cx, cy) {
        nz = Math.max(1, Math.min(4, nz));
        var k = nz / V.z; cx = cx || 0; cy = cy || 0;
        V.x = cx - k * (cx - V.x); V.y = cy - k * (cy - V.y); V.z = nz;
        if (nz === 1) { V.x = 0; V.y = 0; }
        applyView();
    }
    function setFullUI() { var f = isFull(); $('#camview').classList.toggle('isfull', f); measureView(); $('#zFs').setAttribute('aria-label', f ? 'Keluar layar penuh' : 'Layar penuh'); $('#camFull').textContent = f ? 'Keluar layar penuh' : 'Layar penuh'; applyView(); }
    function exitFull() {
        var v = $('#camview');
        if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) { } }
        v.classList.remove('pseudo-full'); document.documentElement.style.overflow = '';
        setFullUI();
    }
    function enterFull() {
        var v = $('#camview');
        function pseudo() { v.classList.add('pseudo-full'); document.documentElement.style.overflow = 'hidden'; setFullUI(); }
        if (v.requestFullscreen) { try { v.requestFullscreen().then(setFullUI, pseudo); } catch (e) { pseudo(); } } else pseudo();
    }
    function toggleFull() { if (isFull()) exitFull(); else enterFull(); }
    function initZoom() {
        var v = $('#camview'), ptrs = {}, pinch = null;
        function rel(x, y) { var r = v.getBoundingClientRect(); return [x - r.left - r.width / 2, y - r.top - r.height / 2]; }
        $('#zIn').addEventListener('click', function () { zoomTo(V.z * 1.3); });
        $('#zOut').addEventListener('click', function () { zoomTo(V.z / 1.3); });
        $('#zLvl').addEventListener('click', function () { zoomTo(1); });
        $('#zFs').addEventListener('click', toggleFull);
        $('#camFull').addEventListener('click', toggleFull);
        $('#vZm').addEventListener('input', function () { zoomTo(this.value / 100); });
        v.addEventListener('wheel', function (e) { if (camimg.hidden) return; e.preventDefault(); var p = rel(e.clientX, e.clientY); zoomTo(V.z * Math.exp(-e.deltaY * 0.0015), p[0], p[1]); }, { passive: false });
        v.addEventListener('dblclick', function (e) { if (camimg.hidden || e.target.closest('.camzoom')) return; var p = rel(e.clientX, e.clientY); if (V.z > 1) zoomTo(1); else zoomTo(2.5, p[0], p[1]); });
        v.addEventListener('pointerdown', function (e) {
            if (e.target.closest('.camzoom') || camimg.hidden) return;
            ptrs[e.pointerId] = [e.clientX, e.clientY];
            try { v.setPointerCapture(e.pointerId); } catch (x) { }
            var ids = Object.keys(ptrs);
            if (ids.length === 2) { var a = ptrs[ids[0]], b = ptrs[ids[1]]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: V.z }; }
        });
        v.addEventListener('pointermove', function (e) {
            var prev = ptrs[e.pointerId]; if (!prev) return;
            ptrs[e.pointerId] = [e.clientX, e.clientY];
            var ids = Object.keys(ptrs);
            if (ids.length >= 2 && pinch) { var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = rel((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); zoomTo(pinch.z * d / pinch.d, m[0], m[1]); }
            else if (ids.length === 1 && V.z > 1) { V.x += e.clientX - prev[0]; V.y += e.clientY - prev[1]; applyView(); }
        });
        function end(e) { delete ptrs[e.pointerId]; pinch = null; }
        v.addEventListener('pointerup', end); v.addEventListener('pointercancel', end);
        document.addEventListener('fullscreenchange', setFullUI);
        window.addEventListener('resize', function () { measureView(); applyView(); });
        document.addEventListener('keydown', function (e) {
            var t = e.target && e.target.tagName;
            if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return;
            if (e.key === 'Escape' && v.classList.contains('pseudo-full')) { exitFull(); return; }
            if (page !== 'kamera' || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === '+' || e.key === '=') zoomTo(V.z * 1.3);
            else if (e.key === '-' || e.key === '_') zoomTo(V.z / 1.3);
            else if (e.key === '0') zoomTo(1);
            else if (e.key === 'f' || e.key === 'F') toggleFull();
        });
        applyView();
    }

    /* ================= Pengaturan ================= */
    function updatePlantSettingsUI() {
        var pd = $('#setPlantDate'), hd = $('#setHarvestDay'), badge = $('#setPlantLockBadge'),
            prev = $('#setHstPreview'), btnLock = $('#btnSavePlantDate'), btnUnlock = $('#btnUnlockPlantDate');
        var locked = S.plantLocked !== false;
        if (pd) {
            pd.value = S.plantDate || '2026-11-21';
            pd.disabled = locked;
        }
        if (hd) {
            hd.value = String(S.harvestDay || 42);
            hd.disabled = locked;
        }
        if (badge) {
            badge.textContent = locked ? '🔒 Terkunci · Berjalan Otomatis' : '🔓 Terbuka · Silakan Ubah & Kunci';
            badge.style.setProperty('--z', locked ? 'var(--ok)' : 'var(--dry)');
        }
        if (btnLock) btnLock.disabled = false;
        if (btnUnlock) btnUnlock.style.display = locked ? 'inline-flex' : 'none';
        if (prev) {
            var h = calcHst(Date.now());
            var st = stageForHst(h);
            prev.textContent = 'Umur aktif hari ini: ' + h + ' HST · Fase ' + st.name + ' (' + st.pct + '% menuju panen · bertambah otomatis setiap pergantian hari).';
        }
    }

    function fillSettings() {
        $('#setUrl').value = S.firebase;
        $('#setPoll').value = String(S.poll);
        $('#setFetchN').value = String(S.fetchN || 60);
        $('#setDry').value = S.dry;
        $('#setWet').value = S.wet;
        $('#setUnit').value = S.unit;
        $('#setClock').value = S.clock;
        $('#setTheme').value = S.theme;
        if ($('#setReportEmail')) $('#setReportEmail').value = S.reportEmail || 'yahyailham897@gmail.com';
        if ($('#setReportEmail2')) $('#setReportEmail2').value = S.reportEmail2 || DEF.reportEmail2;
        if ($('#setReportEmail3')) $('#setReportEmail3').value = S.reportEmail3 || DEF.reportEmail3;
        if ($('#setCamIp')) $('#setCamIp').value = S.camIp || '';
        updatePlantSettingsUI();
        updateBackupStatusUI(lastBkAt, capturedRows.length);
    }
    function applyTheme() {
        var r = document.documentElement;
        if (S.theme === 'system') r.removeAttribute('data-theme'); else r.setAttribute('data-theme', S.theme);
    }
    function restart() { mode = 'live'; hist = []; net = true; }

    /* ================= Report Modal Helpers ================= */
    function openReportModal() {
        var modal = $('#reportModalBackdrop');
        if (!modal) return;

        var realR = last();
        var hasRealSensor = !!realR;
        var r = realR || { tanah: 0, suhu: 0, udara: 0, t: Date.now() };
        var now = new Date();
        var dateStr = now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        var timeStr = now.toLocaleTimeString('id-GB');

        // Update meta in modal
        var tsEl = $('#reportTimestampDisplay');
        if (tsEl) tsEl.textContent = dateStr + ' pukul ' + timeStr;

        // Update sensor previews (0 jika belum ada data sensor)
        if ($('#repTemp')) $('#repTemp').textContent = hasRealSensor ? (num(tc(r.suhu), 1) + ' ' + tu()) : ('0.0 ' + tu());
        if ($('#repHum'))  $('#repHum').textContent  = hasRealSensor ? (num(r.udara, 0) + ' %') : '0 %';
        if ($('#repSoil')) $('#repSoil').textContent = hasRealSensor ? (num(r.tanah, 0) + ' %') : '0 %';

        // Update CNN thumbnail
        var cnn = window.SeladaLastCNN;
        if (!cnn) {
            try { cnn = JSON.parse(localStorage.getItem('selada_last_cnn')); } catch (e) { }
        }
        var thumbImg = $('#reportThumbImg');
        var thumbLbl = $('#reportThumbLabel');
        if (cnn && cnn.imgDataUrl && thumbImg) {
            thumbImg.src = cnn.imgDataUrl;
            thumbImg.style.display = 'block';
            if (thumbLbl) thumbLbl.style.display = 'none';
        } else if (thumbImg) {
            thumbImg.style.display = 'none';
            if (thumbLbl) thumbLbl.style.display = 'block';
        }

        // Build report text
        var pState = pumpState();
        var cnnText = cnn ? (
            '   - Spesies Tanaman  : ' + (cnn.isLettuce === false ? 'Bukan Selada Keriting (Tidak Dikenali)' : 'Selada Keriting (Lactuca sativa var. crispa)') + '\n' +
            '   - Indeks Tinggi    : ' + (cnn.leafHeightCm ? cnn.leafHeightCm + ' cm' : '0.00 cm') + '\n' +
            '   - Lebar Daun       : ' + (cnn.leafWidthCm ? cnn.leafWidthCm + ' cm' : '0.0 cm') + '\n' +
            '   - Fase Kematangan  : ' + (cnn.stageName || 'Standby (0%)') + ' (' + (cnn.maturityPct || 0) + '%)\n' +
            '   - Probabilitas     : Bibit ' + (cnn.probs ? (cnn.probs.bibit || cnn.probs.pertumbuhan) : 0) + '%, Mendekati Panen ' + (cnn.probs ? cnn.probs.mendekati : 0) + '%, Masa Panen ' + (cnn.probs ? cnn.probs.siap : 0) + '%'
        ) : '   - Analisis CNN     : Belum ada citra daun selada dianalisis (0%). Menunggu unggahan foto.';

        var sensorSection = hasRealSensor ? (
            '1. PEMANTAUAN SENSOR IOT REALTIME (ESP32):\n' +
            '   - Kelembapan Tanah : ' + num(r.tanah, 0) + '% (' + zone(r.tanah) + ')\n' +
            '   - Suhu Udara       : ' + num(tc(r.suhu), 1) + ' ' + tu() + '\n' +
            '   - Kelembapan Udara : ' + num(r.udara, 0) + '%\n' +
            '   - Status Pompa Air : ' + (pState.on ? 'Menyala' : 'Mati') + '\n\n'
        ) : (
            '1. PEMANTAUAN SENSOR IOT REALTIME (ESP32):\n' +
            '   - Status Sistem    : STANDBY (Menunggu Data Sensor ESP32)\n' +
            '   - Kelembapan Tanah : 0% (STANDBY - Menunggu Data Alat)\n' +
            '   - Suhu Udara       : 0.0 ' + tu() + ' (STANDBY - Menunggu Data Alat)\n' +
            '   - Kelembapan Udara : 0% (STANDBY - Menunggu Data Alat)\n' +
            '   - Status Pompa Air : Mati (STANDBY)\n\n'
        );

        var lstmSection = (function () {
            var lines = [];
            try {
                var tl = JSON.parse(localStorage.getItem('selada_lstm_cnn_timeline_v1') || 'null');
                if (tl && tl.slots) {
                    [1, 2, 3, 4].forEach(function (d) {
                        var sl = tl.slots[d];
                        if (sl) {
                            lines.push('   - Hari +' + d + ' : ' + sl.stageName + ' (' + sl.pct + '%), Est. Lebar Daun ~' + Number(sl.leafCm || 0).toFixed(1) + ' cm');
                        }
                    });
                }
            } catch (e) { }
            if (lines.length) {
                return '3. PREDIKSI 4 HARI KE DEPAN (TimeDistributed CNN-LSTM):\n' + lines.join('\n') + '\n\n';
            }
            return '3. PREDIKSI 4 HARI KE DEPAN (TimeDistributed CNN-LSTM):\n' +
                '   - Status : STANDBY (Menunggu unggahan foto selada keriting di CNN)\n\n';
        })();

        var noteSection = hasRealSensor ? (
            'Catatan Tambahan:\n' +
            'Kondisi tanaman selada keriting terpantau optimal sesuai standar agronomi. Logika pompa air otomatis merespons ambang batas tanah (65%–78%) dengan baik.'
        ) : (
            'Catatan Tambahan:\n' +
            'Firebase Realtime Database berstatus AKTIF & TERHUBUNG (STANDBY). Belum ada data dari sensor dan alat yang masuk (semua parameter 0%). Data tersimpan permanen saat ini: ' + capturedRows.length + ' data.'
        );

        var reportTpl =
            'Yth. Pembimbing & Tim Laboratorium Smart Farming (Botanic Sync),\n\n' +
            'Berikut ini kami sampaikan Ringkasan Laporan Monitoring & AI Tanaman Selada Keriting (Kelompok 6 · Botanic Sync):\n\n' +
            'Tanggal & Waktu  : ' + dateStr + ' pukul ' + timeStr + ' WIB\n' +
            'Identitas Tim    : Kelompok 6 · Botanic Sync (Budidaya Selada Keriting - Lactuca sativa var. crispa)\n' +
            'Email Tujuan     : ' + (function() {
                var recs = [S.reportEmail || 'yahyailham897@gmail.com'];
                if (S.reportEmail2 && S.reportEmail2.trim()) recs.push(S.reportEmail2.trim());
                if (S.reportEmail3 && S.reportEmail3.trim()) recs.push(S.reportEmail3.trim());
                return recs.join(', ');
            })() + '\n' +
            'Integrasi Cloud  : Firebase Realtime Database (Aktif & Terhubung)\n\n' +
            '════════════════════════════════════════════════════════════\n' +
            sensorSection +
            '2. HASIL ANALISIS CITRA CNN (COMPUTER VISION):\n' +
            cnnText + '\n\n' +
            lstmSection +
            noteSection;

        var txtArea = $('#reportTextContent');
        if (txtArea) txtArea.value = reportTpl;

        modal.hidden = false;
    }


    function closeReportModal() {
        var modal = $('#reportModalBackdrop');
        if (modal) modal.hidden = true;
    }

    async function refreshAllViews(btn, opts) {
        opts = opts || {};
        var svg = btn && btn.querySelector ? btn.querySelector('svg') : null;
        if (btn) btn.disabled = true;
        if (svg) svg.classList.add('spin-icon');
        if (!opts.silent) toast('Menyegarkan semua data & tampilan web...');
        try {
            var res = await Promise.all([
                fetchRows(S.firebase, S.fetchN, 6000).catch(function () { return null; }),
                loadCaptured().catch(function () { return null; }),
                checkLocalBackend(true).catch(function () { return null; })
            ]);
            if (res[0] && res[0].length) {
                merge(res[0]);
                net = true;
            }
            if (page === 'kamera' && S.camIp) camStart();
            Object.keys(EXT).forEach(function (k) {
                if (EXT[k] && EXT[k].render) {
                    try { EXT[k].render(); } catch (e) { }
                }
            });
            fillSettings();
            renderAll();
            if (!opts.silent) toast('Seluruh tampilan web & data permanen berhasil diperbarui.');
        } finally {
            setTimeout(function () {
                if (btn) btn.disabled = false;
                if (svg) svg.classList.remove('spin-icon');
            }, 600);
        }
    }

    /* ================= Bind Events ================= */
    function bind() {
        if ($('#retry')) $('#retry').addEventListener('click', restart);

        // Auto-Sync (10 Menit) Toggle Switches (Header, Dashboard Table, History)
        ['#btnHeaderAutoSyncToggle', '#btnCloudAutoSyncToggle', '#btnHistAutoSyncToggle'].forEach(function (sel) {
            var btn = $(sel);
            if (!btn) return;
            btn.addEventListener('click', async function () {
                btn.disabled = true;
                try {
                    await setAutoSyncEnabled(!autoSync.enabled);
                } finally {
                    btn.disabled = false;
                }
            });
        });

        // Permanent Cloud Capture Table Actions (Manual "Ambil Sekarang" di luar jadwal 10 menit)
        if ($('#btnCapturePermanent')) {
            $('#btnCapturePermanent').addEventListener('click', async function () {
                await captureNow({ manual: true, silent: false, trigger: 'manual' });
            });
        }
        if ($('#histCaptureNowBtn')) {
            $('#histCaptureNowBtn').addEventListener('click', async function () {
                await captureNow({ manual: true, silent: false, trigger: 'manual' });
            });
        }
        if ($('#btnDownloadExcel')) {
            $('#btnDownloadExcel').addEventListener('click', downloadCapturedExcel);
        }
        if ($('#btnRecentMonitorExcel')) {
            $('#btnRecentMonitorExcel').addEventListener('click', downloadCapturedExcel);
        }

        if ($('#btnDashSnapshot')) {
            $('#btnDashSnapshot').addEventListener('click', function () {
                if (window.SeladaSnapshot) window.SeladaSnapshot.capturePage('dashboard', core);
            });
        }
        if ($('#btnDashBackupPy')) {
            $('#btnDashBackupPy').addEventListener('click', async function () {
                this.disabled = true;
                try { await exportBackupPythonManual(); } finally { this.disabled = false; }
            });
        }
        if ($('#btnDashBackupJson')) {
            $('#btnDashBackupJson').addEventListener('click', async function () {
                this.disabled = true;
                try { await exportBackupJsonManual(); } finally { this.disabled = false; }
            });
        }
        if ($('#btnHeaderRefresh')) {
            $('#btnHeaderRefresh').addEventListener('click', function () {
                refreshAllViews(this);
            });
        }
        if ($('#btnHeaderSnapshot')) {
            $('#btnHeaderSnapshot').addEventListener('click', function () {
                if (window.SeladaSnapshot) window.SeladaSnapshot.capturePage(page, core);
            });
        }
        var editingCloudRowId = null;
        function openEditCloudRowModal(rowId) {
            if (!isAccount2()) {
                toast('Fitur edit manual hanya tersedia untuk Akun 2 (admin2@gmail.com).');
                return;
            }
            var row = capturedRows.find(function (r) { return String(r.id) === String(rowId); });
            if (!row) return;
            editingCloudRowId = row.id;
            if ($('#editCloudRowTsInfo')) $('#editCloudRowTsInfo').textContent = (row.ts || fmtTimestamp(row.t)) + ' WIB (' + (row.hst || calcHst(row.t)) + ' HST)';
            if ($('#editRowTanah')) $('#editRowTanah').value = Number(row.tanah || 0).toFixed(1);
            if ($('#editRowSuhu')) $('#editRowSuhu').value = Number(row.suhu || 0).toFixed(1);
            if ($('#editRowUdara')) $('#editRowUdara').value = Number(row.udara || 0).toFixed(1);
            if ($('#editRowPompa')) $('#editRowPompa').value = row.pump ? '1' : '0';
            if ($('#editRowKet')) $('#editRowKet').value = row.keterangan || '';
            if ($('#editCloudRowBackdrop')) $('#editCloudRowBackdrop').style.display = 'flex';
        }
        if ($('#editCloudRowCancel')) {
            $('#editCloudRowCancel').addEventListener('click', function () {
                editingCloudRowId = null;
                if ($('#editCloudRowBackdrop')) $('#editCloudRowBackdrop').style.display = 'none';
            });
        }
        if ($('#editCloudRowSave')) {
            $('#editCloudRowSave').addEventListener('click', async function () {
                if (!editingCloudRowId || !isAccount2()) return;
                var row = capturedRows.find(function (r) { return String(r.id) === String(editingCloudRowId); });
                if (!row) return;
                var tanahV = Number($('#editRowTanah').value);
                var suhuV = Number($('#editRowSuhu').value);
                var udaraV = Number($('#editRowUdara').value);
                if (!isFinite(tanahV) || !isFinite(suhuV) || !isFinite(udaraV)) {
                    toast('Masukkan nilai angka yang valid untuk Tanah, Suhu, dan Udara.');
                    return;
                }
                var isPump = $('#editRowPompa').value === '1';
                var ketV = $('#editRowKet').value.trim();
                row.tanah = Number(Math.max(0, Math.min(100, tanahV)).toFixed(1));
                row.suhu = Number(Math.max(-10, Math.min(80, suhuV)).toFixed(1));
                row.udara = Number(Math.max(0, Math.min(100, udaraV)).toFixed(1));
                row.pump = isPump;
                row.pumpLabel = isPump ? 'Menyala' : 'Mati';
                row.kondisi = ZN[zone(row.tanah)].name;
                if (ketV) row.keterangan = ketV;
                row.editedBy = 'admin2@gmail.com';
                row.editedAt = Date.now();

                saveCapturedLocal();
                if (fbQuotaLimitedUntil <= Date.now()) {
                    try {
                        var fbKey = row.fbKey || row.id;
                        await fetch(permanentBaseUrl() + '/' + encodeURIComponent(fbKey) + '.json', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                tanah: row.tanah,
                                suhu: row.suhu,
                                udara: row.udara,
                                pump: row.pump,
                                pumpLabel: row.pumpLabel,
                                kondisi: row.kondisi,
                                keterangan: row.keterangan,
                                editedBy: row.editedBy,
                                editedAt: row.editedAt
                            })
                        });
                    } catch (eFb) { }
                }
                editingCloudRowId = null;
                if ($('#editCloudRowBackdrop')) $('#editCloudRowBackdrop').style.display = 'none';
                lastRenderedCloudSig = '';
                lastCloudChartSig = '';
                try { window.dispatchEvent(new CustomEvent('selada-tabel-rekap-updated', { detail: { edited: row.id } })); } catch (eEv) { }
                renderAll();
                toast('✅ Data sensor berhasil diperbarui & disinkronkan ke Akun 1 dan Firebase.');
            });
        }
        if ($('#cloudCapturedBody')) {
            $('#cloudCapturedBody').addEventListener('click', function (e) {
                var editBtn = e.target.closest('[data-edit-cap]');
                if (editBtn) {
                    openEditCloudRowModal(editBtn.getAttribute('data-edit-cap'));
                    return;
                }
                var btn = e.target.closest('[data-del-cap]');
                if (!btn) return;
                deleteCaptured(btn.getAttribute('data-del-cap'));
            });
        }
        if ($('#btnFullData')) {
            $('#btnFullData').addEventListener('click', function () {
                fullDataForDate(selectedCloudDate);
            });
        }
        if ($('#btnRapikanData')) {
            $('#btnRapikanData').addEventListener('click', function () {
                rapikanDataForDate(selectedCloudDate);
            });
        }
        if ($('#cloudDateTabs')) {
            $('#cloudDateTabs').addEventListener('click', function (e) {
                var tab = e.target.closest('[data-cloud-date]');
                if (!tab) return;
                var dk = tab.getAttribute('data-cloud-date');
                if (!isWithinCloudDecRange(dk)) return;
                userPickedCloudDate = true;
                selectedCloudDate = dk;
                cloudRowPage = 0;
                try { localStorage.setItem(CLOUD_DATE_KEY, dk); } catch (err) { }
                lastRenderedCloudSig = '';
                renderPermanentCloudTable();
            });
        }
        if ($('#btnCloudDatePrevPage')) {
            $('#btnCloudDatePrevPage').addEventListener('click', function () {
                if (cloudDatePage === null) {
                    var idx = getDecDateRangeList().indexOf(selectedCloudDate);
                    cloudDatePage = idx >= 0 ? Math.floor(idx / CLOUD_DATE_PAGE_SIZE) : 0;
                }
                if (cloudDatePage > 0) {
                    cloudDatePage--;
                    renderPermanentCloudTable._manualDatePage = true;
                    lastRenderedCloudSig = '';
                    renderPermanentCloudTable();
                }
            });
        }
        if ($('#btnCloudDateNextPage')) {
            $('#btnCloudDateNextPage').addEventListener('click', function () {
                var validList = getDecDateRangeList();
                var totalP = Math.max(1, Math.ceil(validList.length / CLOUD_DATE_PAGE_SIZE));
                if (cloudDatePage === null) {
                    var idx = validList.indexOf(selectedCloudDate);
                    cloudDatePage = idx >= 0 ? Math.floor(idx / CLOUD_DATE_PAGE_SIZE) : 0;
                }
                if (cloudDatePage < totalP - 1) {
                    cloudDatePage++;
                    renderPermanentCloudTable._manualDatePage = true;
                    lastRenderedCloudSig = '';
                    renderPermanentCloudTable();
                }
            });
        }
        if ($('#btnCloudRowPrev')) {
            $('#btnCloudRowPrev').addEventListener('click', function () {
                if (cloudRowPage > 0) {
                    cloudRowPage--;
                    lastRenderedCloudSig = '';
                    renderPermanentCloudTable();
                }
            });
        }
        if ($('#btnCloudRowNext')) {
            $('#btnCloudRowNext').addEventListener('click', function () {
                cloudRowPage++;
                lastRenderedCloudSig = '';
                renderPermanentCloudTable();
            });
        }

        // Dashboard, Kamera Refresh & Snapshot Buttons
        if ($('#dbRefreshBtn')) {
            $('#dbRefreshBtn').addEventListener('click', function () { refreshAllViews(this); });
        }
        if ($('#camRefreshTop')) {
            $('#camRefreshTop').addEventListener('click', function () { refreshAllViews(this); });
        }
        if ($('#camPageSnapshotBtn')) {
            $('#camPageSnapshotBtn').addEventListener('click', function () {
                if (window.SeladaSnapshot) window.SeladaSnapshot.capturePage('kamera', core);
            });
        }
        if ($('#camDevicePortal')) {
            $('#camDevicePortal').addEventListener('click', function () {
                if (cam.mode === 'stream' && (cam.run || cam.live)) {
                    camDisconnectBackend(S.camIp, true);
                }
            });
        }

        // Dashboard series selector
        if ($('#dbSeg')) {
            $('#dbSeg').addEventListener('click', function (e) {
                var b = e.target.closest('button'); if (!b) return;
                dbSeries = b.dataset.s;
                $$('#dbSeg button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
                renderAll();
            });
        }

        // Camera
        $('#camGo').addEventListener('click', function () { var ip = cleanIp($('#camip').value); if (!ip) return; S.camIp = ip; save(); syncCamConfigToCloud(); camStart(); });
        $('#camip').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#camGo').click(); });
        $('#portalSave').addEventListener('click', function () {
            var ip = cleanIp($('#portalip').value) || '192.168.4.2';
            S.portalIp = ip; $('#portalip').value = ip; save(); syncCamConfigToCloud(); updatePortalLink(); toast('IP portal disimpan: ' + ip);
        });
        $('#portalip').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#portalSave').click(); });
        $('#useAp').addEventListener('click', function () { $('#portalip').value = '192.168.4.2'; $('#portalSave').click(); });
        $('#camReload').addEventListener('click', function () { camStart(); });
        $('#camOff').addEventListener('click', function () { cam.want = false; camStop(true, true); camSetAutoStatus('idle', 'Kamera diputuskan. Klik Hubungkan untuk masuk kembali.'); camIdle(); $('#camOff').hidden = true; });
        $('#camMode').addEventListener('click', function (e) {
            var b = e.target.closest('button'); if (!b) return;
            cam.mode = b.dataset.m;
            $$('#camMode button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
            $('#intRow').hidden = cam.mode !== 'foto';
            if (cam.run || cam.want) camStart();
        });
        $('#intRow').hidden = true;
        $('#camInt').addEventListener('change', function () { cam.interval = Number(this.value); });
        function addGalleryDataUrl(dataUrl, fname) {
            gallery.unshift({ dataUrl: dataUrl, t: Date.now(), name: fname || ('selada_cam_' + Date.now() + '.jpeg') });
            if (gallery.length > 24) gallery.pop();
            saveGallery();
            renderGallery();
        }
        $('#camSnap').addEventListener('click', async function () {
            if (camimg.hidden || !camimg.naturalWidth) {
                // Jika kamera belum tersambung, arahkan ke File Manager untuk memilih gambar .jpeg
                if ($('#camFileImport')) {
                    toast('Kamera belum aktif — pilih gambar .jpeg dari File Manager.');
                    $('#camFileImport').click();
                } else {
                    toast('Belum ada gambar untuk diambil.');
                }
                return;
            }
            var now = new Date();
            var fname = 'selada_cam_' + now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0') + '_' +
                String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0') + String(now.getSeconds()).padStart(2, '0') + '.jpeg';
            var dataUrl = null;
            try {
                var c = document.createElement('canvas');
                c.width = camimg.naturalWidth; c.height = camimg.naturalHeight;
                var ctx = c.getContext('2d');
                var br = $('#vBr') ? $('#vBr').value : '100';
                var ct = $('#vCt') ? $('#vCt').value : '100';
                var sat = $('#vSat') ? $('#vSat').value : '100';
                if (ctx && 'filter' in ctx && (br !== '100' || ct !== '100' || sat !== '100')) {
                    ctx.filter = 'brightness(' + br + '%) contrast(' + ct + '%) saturate(' + sat + '%)';
                }
                ctx.drawImage(camimg, 0, 0);
                dataUrl = c.toDataURL('image/jpeg', 0.92);
            } catch (e) {
                // Fallback proxy backend agar tidak terkena CORS tainted canvas
                try {
                    if (S.camIp) {
                        var res = await fetch(camApiBase() + '/api/camera/snapshot?ip=' + encodeURIComponent(S.camIp), { cache: 'no-store' });
                        if (res.ok) {
                            var blob = await res.blob();
                            dataUrl = await new Promise(function (resolve) {
                                var fr = new FileReader();
                                fr.onload = function (ev) { resolve(ev.target.result); };
                                fr.readAsDataURL(blob);
                            });
                        }
                    }
                } catch (e2) { }
            }
            if (!dataUrl) { toast('Foto gagal diambil dari kamera.'); return; }
            addGalleryDataUrl(dataUrl, fname);
            await saveJpegToFileManager(dataUrl, fname);
        });
        if ($('#camImportBtn') && $('#camFileImport')) {
            $('#camImportBtn').addEventListener('click', function () { $('#camFileImport').click(); });
            $('#camFileImport').addEventListener('change', function () {
                var f = this.files && this.files[0];
                if (!f) return;
                var reader = new FileReader();
                reader.onload = function (ev) {
                    var img = new Image();
                    img.onload = function () {
                        var c = document.createElement('canvas');
                        c.width = img.naturalWidth || img.width;
                        c.height = img.naturalHeight || img.height;
                        c.getContext('2d').drawImage(img, 0, 0);
                        var jpegUrl = c.toDataURL('image/jpeg', 0.92);
                        var baseName = f.name.replace(/\.[^.]+$/, '') + '.jpeg';
                        addGalleryDataUrl(jpegUrl, baseName);
                        toast('Gambar dimasukkan ke Galeri foto sesi ini.');
                    };
                    img.src = ev.target.result;
                };
                reader.readAsDataURL(f);
                this.value = '';
            });
        }
        $('#galClear').addEventListener('click', async function () {
            if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat menghapus galeri.'); return; }
            var ok = await confirmAction('Kosongkan Galeri', 'Hapus seluruh foto sesi kamera di galeri ini?');
            if (!ok) return;
            gallery = []; saveGallery(); renderGallery();
            toast('Galeri foto sesi kamera dikosongkan.');
        });

        // Modal Zoom Galeri Kamera
        if ($('#camZoomClose')) $('#camZoomClose').addEventListener('click', closeCamZoom);
        if ($('#camZoomIn')) $('#camZoomIn').addEventListener('click', function () { camZoomState.z = Math.min(5, camZoomState.z * 1.25); applyCamZoomModal(); });
        if ($('#camZoomOut')) $('#camZoomOut').addEventListener('click', function () { camZoomState.z = Math.max(0.5, camZoomState.z / 1.25); if (camZoomState.z <= 1) { camZoomState.x = 0; camZoomState.y = 0; } applyCamZoomModal(); });
        if ($('#camZoomPct')) $('#camZoomPct').addEventListener('click', function () { camZoomState.z = 1; camZoomState.x = 0; camZoomState.y = 0; applyCamZoomModal(); });
        if ($('#camZoomDownload')) $('#camZoomDownload').addEventListener('click', function () {
            var it = gallery[camZoomState.idx];
            if (it) saveJpegToFileManager(it.dataUrl, it.name);
        });
        if ($('#camZoomModal')) {
            $('#camZoomModal').addEventListener('click', function (e) { if (e.target === this) closeCamZoom(); });
        }
        if ($('#camZoomStage')) {
            var zStage = $('#camZoomStage'), zDrag = null;
            zStage.addEventListener('wheel', function (e) {
                e.preventDefault();
                var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
                camZoomState.z = Math.max(0.5, Math.min(5, camZoomState.z * factor));
                if (camZoomState.z <= 1) { camZoomState.x = 0; camZoomState.y = 0; }
                applyCamZoomModal();
            }, { passive: false });
            zStage.addEventListener('pointerdown', function (e) { zDrag = [e.clientX, e.clientY]; try { zStage.setPointerCapture(e.pointerId); } catch (x) { } });
            zStage.addEventListener('pointermove', function (e) {
                if (!zDrag) return;
                camZoomState.x += e.clientX - zDrag[0];
                camZoomState.y += e.clientY - zDrag[1];
                zDrag = [e.clientX, e.clientY];
                applyCamZoomModal();
            });
            zStage.addEventListener('pointerup', function () { zDrag = null; });
            zStage.addEventListener('pointercancel', function () { zDrag = null; });
        }
        ['vBr', 'vCt', 'vSat', 'vSharp', 'vMir', 'vRot'].forEach(function (id) {
            if ($('#' + id)) $('#' + id).addEventListener('input', applyView);
        });

        // Pengaturan & Email Laporan Gmail
        if ($('#btnSaveReportEmail')) {
            $('#btnSaveReportEmail').addEventListener('click', async function () {
                if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat mengubah pengaturan.'); return; }
                var em1 = $('#setReportEmail') ? $('#setReportEmail').value.trim() : '';
                var em2 = $('#setReportEmail2') ? $('#setReportEmail2').value.trim() : '';
                var em3 = $('#setReportEmail3') ? $('#setReportEmail3').value.trim() : '';
                if (!em1) { toast('Masukkan minimal 1 alamat email penerima utama.'); return; }
                var ok = await confirmAction('Simpan Email Laporan', 'Simpan perubahan daftar email penerima laporan Gmail?', { confirmText: 'Simpan', danger: false });
                if (!ok) return;
                S.reportEmail = em1;
                S.reportEmail2 = em2;
                S.reportEmail3 = em3;
                save();
                var recs = [em1];
                if (em2) recs.push(em2);
                if (em3) recs.push(em3);
                toast('Alamat email tersimpan (' + recs.length + ' penerima): ' + recs.join(', '));
            });
        }
        if ($('#btnSaveCamIp')) {
            $('#btnSaveCamIp').addEventListener('click', async function () {
                if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat mengubah IP kamera.'); return; }
                var ip = cleanIp($('#setCamIp').value);
                var ok = await confirmAction('Simpan IP Kamera', 'Simpan perubahan IP default kamera ESP32-CAM menjadi "' + (ip || '(kosong)') + '"?', { confirmText: 'Simpan', danger: false });
                if (!ok) return;
                S.camIp = ip;
                save();
                toast('IP default kamera ESP32-CAM disimpan: ' + (ip || '(kosong)'));
            });
        }
        if ($('#btnOpenTemplateSettings')) {
            $('#btnOpenTemplateSettings').addEventListener('click', openReportModal);
        }
        if ($('#btnHeaderKirimLaporan')) {
            $('#btnHeaderKirimLaporan').addEventListener('click', openReportModal);
        }

        // Modal Actions
        if ($('#btnCloseModalTop')) $('#btnCloseModalTop').addEventListener('click', closeReportModal);
        if ($('#btnCloseModalBottom')) $('#btnCloseModalBottom').addEventListener('click', closeReportModal);
        if ($('#reportModalBackdrop')) {
            $('#reportModalBackdrop').addEventListener('click', function (e) {
                if (e.target === this) closeReportModal();
            });
        }
        if ($('#btnCopyReportText')) {
            $('#btnCopyReportText').addEventListener('click', function () {
                var txt = $('#reportTextContent') ? $('#reportTextContent').value : '';
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(txt).then(function () {
                        toast('Teks laporan berhasil disalin ke clipboard!');
                    }).catch(function () {
                        toast('Silakan salin teks secara manual.');
                    });
                } else {
                    toast('Teks laporan siap disalin.');
                }
            });
        }
        if ($('#btnSendGmailAction')) {
            $('#btnSendGmailAction').addEventListener('click', function () {
                var recs = [S.reportEmail || 'yahyailham897@gmail.com'];
                if (S.reportEmail2 && S.reportEmail2.trim()) recs.push(S.reportEmail2.trim());
                if (S.reportEmail3 && S.reportEmail3.trim()) recs.push(S.reportEmail3.trim());
                var toEmail = recs.join(',');
                var subject = 'Laporan Monitoring & AI Tanaman Selada Keriting - Kelompok 6 Botanic Sync';
                var body = $('#reportTextContent') ? $('#reportTextContent').value : '';
                var gmailUrl = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(toEmail) + '&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
                window.open(gmailUrl, '_blank');
            });
        }

        function applyFirebaseUrlSetting() {
            var v = ($('#setUrl') && $('#setUrl').value || '').trim();
            if (!v) {
                toast('Masukkan Link Tautan Firebase terlebih dahulu.');
                return;
            }
            if (!/^https?:\/\//i.test(v)) {
                toast('Format URL tidak valid (harus diawali http:// atau https://).');
                return;
            }
            S.firebase = v;
            fbQuotaLimitedUntil = 0;
            save();
            restart();
            loadCaptured();
            var m = $('#testMsg');
            if (m) { m.className = 'msg good'; m.textContent = 'Tautan Firebase disimpan & diterapkan.'; }
            toast('✅ Tautan Firebase disimpan & diterapkan.');
        }
        $('#setUrl').addEventListener('change', applyFirebaseUrlSetting);
        if ($('#btnSaveFirebaseUrl')) {
            $('#btnSaveFirebaseUrl').addEventListener('click', applyFirebaseUrlSetting);
        }
        $('#setPoll').addEventListener('change', function () { S.poll = Number(this.value); save(); });
        $('#setFetchN').addEventListener('change', function () { S.fetchN = Number(this.value); save(); restart(); });
        $('#setUnit').addEventListener('change', function () { S.unit = this.value; save(); renderAll(); });
        $('#setClock').addEventListener('change', function () { S.clock = this.value; save(); renderAll(); });
        $('#setTheme').addEventListener('change', function () { S.theme = this.value; save(); applyTheme(); });
        function zoneSave() {
            var d = Number($('#setDry').value), w = Number($('#setWet').value), m = $('#zoneMsg');
            if (!(d >= 1 && w <= 99 && d < w)) { m.className = 'msg err'; m.textContent = 'Batas kering harus lebih kecil dari batas basah.'; return; }
            S.dry = d; S.wet = w; save(); renderAll();
            m.className = 'msg good'; m.textContent = 'Tersimpan. Pompa tetap mengikuti program di ESP32.';
        }
        $('#setDry').addEventListener('change', zoneSave); $('#setWet').addEventListener('change', zoneSave);
        $('#testBtn').addEventListener('click', async function () {
            var m = $('#testMsg'), url = $('#setUrl').value.trim(); m.className = 'msg'; m.textContent = 'Menguji…';
            try {
                var rows = await fetchRows(url, 1, 6000);
                m.className = 'msg good'; m.textContent = rows.length ? 'Tersambung. Data terbaru pukul ' + fmtT(rows[0].t) + '.' : 'Tersambung, tetapi belum ada data di alamat ini.';
            } catch (e) { m.className = 'msg err'; m.textContent = 'Tidak bisa membaca alamat ini. Cek URL, aturan baca Firebase, dan koneksi internet.'; }
        });
        if ($('#btnSavePlantDate')) {
            $('#btnSavePlantDate').addEventListener('click', async function () {
                if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat mengubah tanggal tanam.'); return; }
                var pd = $('#setPlantDate') ? $('#setPlantDate').value : '';
                var hd = $('#setHarvestDay') ? Number($('#setHarvestDay').value) : 42;
                if (!pd) { toast('Pilih tanggal mulai tanam terlebih dahulu.'); return; }
                if (!(hd >= 20 && hd <= 90)) hd = 42;
                var ok = await confirmAction('Simpan & Kunci Tanggal Tanam', 'Simpan tanggal mulai tanam "' + pd + '" dengan target panen ' + hd + ' HST?', { confirmText: 'Simpan & Kunci', danger: false });
                if (!ok) return;
                S.plantDate = pd;
                S.harvestDay = hd;
                S.plantLocked = true;
                S.plantMigrated12 = true;
                save();
                updatePlantSettingsUI();
                if (EXT.lstm && EXT.lstm.render) { try { EXT.lstm.render(); } catch (e) { } }
                renderAll();
                toast('Tanggal tanam dikunci (' + pd + ' · ' + calcHst(Date.now()) + ' HST) dan berjalan otomatis setiap hari.');
            });
        }
        if ($('#btnUnlockPlantDate')) {
            $('#btnUnlockPlantDate').addEventListener('click', function () {
                S.plantLocked = false;
                updatePlantSettingsUI();
                toast('Kunci tanggal tanam dibuka sementara. Klik "Simpan & Kunci HST" setelah diubah.');
            });
        }
        if ($('#btnBackupNow')) {
            $('#btnBackupNow').addEventListener('click', async function () {
                this.disabled = true;
                try {
                    await runAutoBackup('manual');
                    toast('Backup lengkap berhasil disimpan (' + capturedRows.length + ' data permanen).');
                } finally { this.disabled = false; }
            });
        }
        if ($('#btnBackupPy')) {
            $('#btnBackupPy').addEventListener('click', async function () {
                this.disabled = true;
                try { await exportBackupPythonManual(); } finally { this.disabled = false; }
            });
        }
        if ($('#btnBackupDownload')) {
            $('#btnBackupDownload').addEventListener('click', async function () {
                this.disabled = true;
                try { await exportBackupJsonManual(); } finally { this.disabled = false; }
            });
        }
        if ($('#btnCloudChartPlayPause')) {
            $('#btnCloudChartPlayPause').addEventListener('click', function () {
                cloudChartPlayback.playing = !cloudChartPlayback.playing;
                this.textContent = cloudChartPlayback.playing ? '⏸️ Jeda' : '▶️ Lanjut';
                updateCloudChartPlayhead();
                toast(cloudChartPlayback.playing ? '▶️ Pemutaran grafik riwayat live dilanjutkan (1 detik).' : '⏸️ Pemutaran grafik riwayat dijeda.');
            });
        }
        function buildMinimalZipBlob(fileEntries) {
            var crcTable = (function () {
                var t = new Uint32Array(256);
                for (var n = 0; n < 256; n++) {
                    var c = n;
                    for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
                    t[n] = c >>> 0;
                }
                return t;
            })();
            function crc32(bytes) {
                var c = 0xffffffff;
                for (var i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
                return (c ^ 0xffffffff) >>> 0;
            }
            var enc = new TextEncoder();
            var locals = [], centrals = [], offset = 0;
            fileEntries.forEach(function (ent) {
                var nameBytes = enc.encode(ent.path);
                var data = ent.bytes;
                var crc = crc32(data);
                var lh = new Uint8Array(30 + nameBytes.length);
                var lv = new DataView(lh.buffer);
                lv.setUint32(0, 0x04034b50, true);
                lv.setUint16(4, 20, true);
                lv.setUint16(8, 0, true);
                lv.setUint32(14, crc, true);
                lv.setUint32(18, data.length, true);
                lv.setUint32(22, data.length, true);
                lv.setUint16(26, nameBytes.length, true);
                lh.set(nameBytes, 30);
                locals.push(lh, data);

                var ch = new Uint8Array(46 + nameBytes.length);
                var cv = new DataView(ch.buffer);
                cv.setUint32(0, 0x02014b50, true);
                cv.setUint16(4, 20, true);
                cv.setUint16(6, 20, true);
                cv.setUint32(16, crc, true);
                cv.setUint32(20, data.length, true);
                cv.setUint32(24, data.length, true);
                cv.setUint16(28, nameBytes.length, true);
                cv.setUint32(42, offset, true);
                ch.set(nameBytes, 46);
                centrals.push(ch);
                offset += lh.length + data.length;
            });
            var centralLen = centrals.reduce(function (s, a) { return s + a.length; }, 0);
            var eocd = new Uint8Array(22);
            var ev = new DataView(eocd.buffer);
            ev.setUint32(0, 0x06054b50, true);
            ev.setUint16(8, fileEntries.length, true);
            ev.setUint16(10, fileEntries.length, true);
            ev.setUint32(12, centralLen, true);
            ev.setUint32(16, offset, true);
            return new Blob(locals.concat(centrals, [eocd]), { type: 'application/zip' });
        }
        async function saveLatestSnapshotToCloud() {
            if (isReadOnly()) {
                toast('Mode User (Read-Only): Hanya Admin yang dapat menyimpan kondisi terbaru.');
                return;
            }
            var btn = $('#btnSaveTerbaru');
            var msgEl = $('#saveTerbaruMsg');
            if (btn) btn.disabled = true;
            if (msgEl) { msgEl.className = 'msg'; msgEl.textContent = 'Menyimpan kondisi terbaru ke Firebase Cloud...'; }
            try {
                var now = Date.now();
                var snapPayload = {
                    savedAt: now,
                    savedBy: getAuthUser(),
                    settings: clone(S),
                    capturedRows: capturedRows.slice(0, MAX_CAP)
                };
                try { localStorage.setItem('selada_saved_snapshot_at_v1', String(now)); } catch (eLs) { }
                save();
                saveCapturedLocal();
                var root = firebaseRtdbRoot().replace(/\/$/, '');
                var res = await fetch(root + '/kelompok6_saved_snapshot.json', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(snapPayload)
                });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                var wib = fmtTimestamp(now).slice(11, 19);
                if (msgEl) { msgEl.className = 'msg good'; msgEl.textContent = '✅ Tersimpan ke Cloud (' + wib + ' WIB · ' + snapPayload.capturedRows.length + ' data). Link baru akan langsung memuat kondisi ini.'; }
                toast('💾 Save Terbaru berhasil! Kondisi web tersinkron ke Firebase & Akun 2.');
            } catch (e) {
                if (msgEl) { msgEl.className = 'msg err'; msgEl.textContent = 'Gagal menyimpan ke Firebase: ' + (e && e.message ? e.message : 'Cek koneksi'); }
                toast('Gagal menyimpan ke Firebase Cloud.');
            } finally {
                if (btn) btn.disabled = false;
            }
        }
        if ($('#btnSaveTerbaru')) {
            $('#btnSaveTerbaru').addEventListener('click', saveLatestSnapshotToCloud);
        }
        if ($('#btnBackupExcel')) {
            $('#btnBackupExcel').addEventListener('click', function () {
                downloadCapturedExcel();
            });
        }
        if ($('#btnBackupSourceZip')) {
            $('#btnBackupSourceZip').addEventListener('click', async function () {
                var ok = await confirmAction(
                    'Backup Source Code Proyek (ZIP)',
                    'Kompres dan unduh seluruh file source code proyek (api, backend, img, js, index.html, script.js, style.css, dll.) ke dalam satu arsip ZIP?',
                    { okText: '📦 Unduh ZIP', okColor: '#7c3aed' }
                );
                if (!ok) return;
                this.disabled = true;
                toast('📦 Mengompres source code proyek ke ZIP...');
                try {
                    var blob = null;
                    try {
                        var res = await fetch(camApiBase() + '/api/backup/source-zip', { cache: 'no-store' });
                        var fCnt = Number(res.headers.get('X-Zip-File-Count') || 0);
                        if (res.ok && (fCnt === 0 || fCnt >= 15)) {
                            blob = await res.blob();
                        }
                    } catch (eApi) { }

                    if (!blob) {
                        var knownFiles = [
                            'index.html', 'script.js', 'style.css', 'requirements.txt', 'run.bat', 'run.sh', 'vercel.json',
                            'api/index.py', 'backend/app.py', 'backend/config.py', 'backend/requirements.txt',
                            'backend/services/__init__.py', 'backend/services/backup_service.py', 'backend/services/camera_service.py',
                            'backend/services/data_service.py', 'backend/services/forecast_service.py', 'backend/services/lstm_service.py', 'backend/services/scan_service.py',
                            'backend/utils/__init__.py', 'backend/utils/evaluation.py', 'backend/utils/preprocessing.py', 'backend/utils/status.py',
                            'img/selada_sample.jpg',
                            'js/lib/charts.js', 'js/lib/imageinput.js', 'js/lib/mlui.js', 'js/lib/settings-ml.js', 'js/lib/snapshot.js', 'js/lib/status.js', 'js/lib/xlsx.js',
                            'js/ml/api.js', 'js/ml/cnn.js', 'js/ml/config.js', 'js/ml/forecast.js', 'js/ml/lstm.js', 'js/ml/scan.js',
                            'js/pages/cnn_page.js', 'js/pages/history_page.js', 'js/pages/lstm_page.js'
                        ];
                        var fetched = await Promise.all(knownFiles.map(function (fp) {
                            return fetch(fp, { cache: 'no-store' })
                                .then(function (r) { return r.ok ? r.arrayBuffer() : null; })
                                .then(function (ab) { return ab ? { path: fp, bytes: new Uint8Array(ab) } : null; })
                                .catch(function () { return null; });
                        }));
                        var entries = fetched.filter(Boolean);
                        var enc = new TextEncoder();
                        entries.push({ path: 'backend/cache/captured_permanen.json', bytes: enc.encode(JSON.stringify(capturedRows, null, 2)) });
                        entries.push({ path: 'backend/cache/web_backup_latest.json', bytes: enc.encode(JSON.stringify(collectBackupPayload(), null, 2)) });
                        if (!entries.length) throw new Error('Tidak ada file proyek yang dapat diakses.');
                        blob = buildMinimalZipBlob(entries);
                    }

                    var fname = 'monitoring_selada_source_' + new Date().toISOString().slice(0, 10) + '.zip';
                    var a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = fname;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3500);
                    toast('✅ Backup Source Code (ZIP) berhasil diunduh: ' + fname);
                } catch (err) {
                    toast('❌ Gagal mengunduh Backup Source Code ZIP: ' + (err.message || err));
                } finally {
                    this.disabled = false;
                }
            });
        }
        if ($('#btnBackupRestore')) {
            $('#btnBackupRestore').addEventListener('click', async function () {
                this.disabled = true;
                try {
                    var ok = await autoRestoreIfDamaged(true);
                    toast(ok ? 'Data & backup berhasil dipulihkan!' : 'Belum ada snapshot backup untuk dipulihkan.');
                } finally { this.disabled = false; }
            });
        }
        if ($('#btnResetCnnLstm')) {
            $('#btnResetCnnLstm').addEventListener('click', async function () {
                if (isReadOnly()) {
                    toast('Mode User (Read-Only): Hanya Admin yang dapat mereset data CNN & LSTM.');
                    return;
                }
                var ok = await confirmAction(
                    'Reset Data CNN & LSTM',
                    'Hapus seluruh riwayat foto CNN, tabel prediksi CNN, serta timeline & kartu prediksi LSTM? Data tabel sensor utama tetap aman.',
                    { okText: 'Ya, Reset CNN & LSTM', okColor: '#ef4444' }
                );
                if (!ok) return;
                [
                    'selada_last_cnn',
                    'selada_cnn_stored_photos_v1',
                    'selada_cnn_uploaded_table_v1',
                    'selada_cnn_comp_pred_v1',
                    'selada_cnn_posneg_log_v1',
                    'selada_lstm_cnn_timeline_v2',
                    'selada_lstm_cnn_timeline_v1',
                    'selada_lstm_card_images',
                    'selada_lstm_card_widths',
                    'selada_current_dap_v1',
                    'selada_lstm_auto_dap_v1'
                ].forEach(function (k) {
                    try { localStorage.removeItem(k); } catch (e) { }
                });
                window.SeladaLastCNN = null;
                await runAutoBackup('reset_cnn_lstm');
                try {
                    if (EXT.cnn && EXT.cnn.enter) EXT.cnn.enter();
                    if (EXT.lstm && EXT.lstm.enter) EXT.lstm.enter();
                } catch (eMod) { }
                renderAll();
                toast('🔄 Seluruh data & riwayat CNN + LSTM berhasil direset.');
            });
        }
    }

    /* ================= Core API ================= */
    var core = {
        settings: function () { return S; },
        hist: function () { return hist; },
        last: last,
        mode: function () { return mode; },
        netOk: function () { return net; },
        pump: pumpState,
        pumpHTML: pumpHTML,
        pumpOn: rowOn,
        pumpStats: pumpStats,
        fmtT: fmtT,
        fmtDate: fmtDate,
        tc: tc,
        tu: tu,
        num: num,
        dur: dur,
        avg: avg,
        toast: toast,
        confirmAction: confirmAction,
        isReadOnly: function () { return isReadOnly(); },
        userRole: function () { return getAuthRole(); },
        zone: zone,
        ZN: ZN,
        pushTime: pushTime,
        save: save,
        lineChart: lineChart,
        spark: spark,
        cfg: cfg,
        win: win,
        rerender: function () { renderAll(); },
        current: function () { return page; },
        go: function (id) { location.hash = id; },
        camLastFrame: function () { return cam.lastFrame; },
        cameraApiBase: camApiBase,
        cameraProxyOk: function () { return cam.proxyOk; },
        captured: function () { return capturedRows; },
        captureNow: captureNow,
        isAutoSyncEnabled: function () { return !!autoSync.enabled; },
        setAutoSyncEnabled: setAutoSyncEnabled,
        autoSyncStatus: function () { return Object.assign({}, autoSync); },
        updateAutoSyncUI: updateAutoSyncStatusUI,
        deleteCaptured: deleteCaptured,
        clearCaptured: clearCaptured,
        downloadCapturedExcel: downloadCapturedExcel,
        calcHst: calcHst,
        stageForHst: stageForHst,
        fmtTimestamp: fmtTimestamp,
        refreshAll: refreshAllViews,
        backupNow: function (reason) { scheduleAutoBackup(reason || 'auto', true); }
    };

    // Load external modules
    (window.SeladaModules || []).forEach(function (f) {
        try {
            [].concat(f(core)).forEach(function (m) {
                if (m && m.id) {
                    EXT[m.id] = m;
                    // Replace existing stub in PAGES if same id, else push
                    var idx = PAGES.findIndex ? PAGES.findIndex(function(p){ return p.id === m.id; }) : -1;
                    if (idx < 0) { for (var _i=0;_i<PAGES.length;_i++) { if(PAGES[_i].id===m.id){idx=_i;break;} } }
                    if (idx >= 0) { PAGES[idx] = m; } else { PAGES.push(m); }
                }
            });
        } catch (e) { console.error('Modul gagal dimuat:', e); }
    });
    PAGES.sort(function (a, b) { return (a.o || 500) - (b.o || 500); });
    window.Selada = core;

    buildNav(); bind(); initZoom(); initNav();
    Object.keys(EXT).forEach(function (k) { if (EXT[k].init) { try { EXT[k].init(); } catch (e) { console.error(e); } } });
    if (S.theme !== 'system') applyTheme();

    window.addEventListener('hashchange', function () { route(); });
    document.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('a[href^="#"]') : null;
        if (!a) return;
        var id = a.getAttribute('href').slice(1);
        if (!PAGES.some(function (p) { return p.id === id; })) return;
        e.preventDefault();
        try { history.pushState(null, '', '#' + id); } catch (err) { }
        route(id);
    });
    route();

    var lastW = 0;
    if (window.ResizeObserver) new ResizeObserver(function () {
        var w = $('.main').clientWidth;
        if (w !== lastW) { lastW = w; requestAnimationFrame(renderAll); }
    }).observe($('.main'));

    setInterval(function () { renderHeader(); }, 1000);

    // Lepaskan soket kamera & simpan cloud backup saat tab ditutup/berpindah agar data hosted/lokal tidak hilang
    window.addEventListener('pagehide', function () {
        sendDeviceOfflineBeacon();
        if (cam.run || cam.live) camDisconnectBackend(S.camIp, false);
        try { runAutoBackup('pagehide'); } catch (e) { }
    });
    window.addEventListener('beforeunload', sendDeviceOfflineBeacon);
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
            if (autoSync.enabled) {
                try { runAutoBackup('hidden'); } catch (e) { }
            }
        } else if (document.visibilityState === 'visible') {
            fbQuotaLimitedUntil = 0;
            if (polling) {
                loadCaptured(true).catch(function () { });
            }
            if (autoSync.enabled && autoSync.started) {
                updateAutoSyncStatusUI();
                if (!autoSync.busy && autoSync.nextSyncAt > 0 && Date.now() >= autoSync.nextSyncAt) {
                    captureNow({ silent: true, manual: false, trigger: 'auto_10m' });
                } else if (cam.proxyOk !== false) {
                    syncPassiveFromLocalServer();
                }
            }
        }
    });
    window.addEventListener('focus', function () {
        if (polling && autoSync.enabled && autoSync.started && !autoSync.busy && autoSync.nextSyncAt > 0 && Date.now() >= autoSync.nextSyncAt) {
            captureNow({ silent: true, manual: false, trigger: 'auto_10m' });
        }
    });
    // Saat perangkat terhubung ke jaringan WiFi lagi, langsung pulihkan dari Mode Lokal & cek jadwal sinkronisasi 10 menit
    window.addEventListener('online', function () {
        fbQuotaLimitedUntil = 0;
        if (polling) {
            loadCaptured(true).catch(function () { });
        }
        if (!autoSync.enabled) return;
        if (page === 'kamera' && S.camIp && !cam.live && cam.want !== false) {
            camStart();
        }
        if (autoSync.started && !autoSync.busy && autoSync.nextSyncAt > 0 && Date.now() >= autoSync.nextSyncAt) {
            captureNow({ silent: true, manual: false, trigger: 'auto_10m' });
        }
    });

    /* ================= Multi-Device Live Sync, Background Worker & Tim Pengembang ================= */
    var DEVICE_SESSION_ID = (function () {
        var k = 'selada_device_session_id';
        try {
            var ex = sessionStorage.getItem(k);
            if (ex) return ex;
            var id = 'dev_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36).slice(-4);
            sessionStorage.setItem(k, id);
            return id;
        } catch (e) {
            return 'dev_' + Math.random().toString(36).slice(2, 10);
        }
    })();

    function detectDeviceType() {
        var ua = navigator.userAgent || '';
        var uad = navigator.userAgentData;
        var touchPts = Number(navigator.maxTouchPoints || 0);
        var minSide = Math.min(window.screen ? window.screen.width : 1024, window.screen ? window.screen.height : 768);
        if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (touchPts > 1 && /Macintosh/i.test(ua)) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
            return 'Tablet';
        }
        if ((uad && uad.mobile) || /Mobile|Android|iPhone|iPod/i.test(ua) || (touchPts > 0 && minSide <= 540)) {
            return 'HP / Smartphone';
        }
        return 'Laptop / Desktop (PC)';
    }

    function detectDeviceLabel() {
        var ua = navigator.userAgent || '';
        var uad = navigator.userAgentData;
        var plat = (uad && uad.platform) || '';
        var os = /Android/i.test(ua) || /Android/i.test(plat) ? 'Android'
            : (/iPhone|iPad|iPod/i.test(ua) || /iOS/i.test(plat) ? 'iOS'
            : (/Windows/i.test(ua) || /Windows/i.test(plat) ? 'Windows'
            : (/Mac/i.test(ua) || /macOS/i.test(plat) ? 'macOS' : 'Linux')));
        var br = /Edg/i.test(ua) ? 'Edge' : (/Chrome/i.test(ua) ? 'Chrome' : (/Firefox/i.test(ua) ? 'Firefox' : (/Safari/i.test(ua) ? 'Safari' : 'Browser')));
        return br + ' · ' + os + ' (' + detectDeviceType() + ')';
    }

    function presenceCloudUrl(devId) {
        var base = firebaseRtdbRoot().replace(/\/$/, '');
        return devId ? (base + '/active_devices/' + encodeURIComponent(devId) + '.json') : (base + '/active_devices.json');
    }

    function teamCloudUrl() {
        return firebaseRtdbRoot().replace(/\/$/, '') + '/kelompok6_team.json';
    }

    function renderActiveDevicesUI(devices) {
        var arr = Array.isArray(devices) && devices.length ? devices : [{
            deviceId: DEVICE_SESSION_ID,
            label: detectDeviceLabel(),
            deviceType: detectDeviceType(),
            ip: 'Lokal',
            status: 'Online Live',
            page: page || 'dashboard',
            lastSeenWib: fmtTimestamp(Date.now()).slice(11, 19)
        }];
        var cnt = arr.length;
        if ($('#activeDevicesCount')) $('#activeDevicesCount').textContent = cnt + ' Perangkat Aktif';
        if ($('#activeDevicesPanelBadge')) $('#activeDevicesPanelBadge').textContent = cnt + ' Perangkat Aktif';
        var listEl = $('#activeDevicesList');
        if (!listEl) return;
        listEl.innerHTML = arr.map(function (d) {
            var isMe = d.deviceId === DEVICE_SESSION_ID;
            var ipOrSess = (d.ip ? ('IP: ' + d.ip + ' · ') : '') + 'Sesi: ' + String(d.deviceId || '').slice(0, 12);
            return '<div class="active-device-chip' + (isMe ? ' is-self' : '') + '">' +
                '<span class="adp-dot"></span>' +
                '<div class="adc-info">' +
                    '<div class="adc-top-line">' +
                        '<b>' + escHtml(d.label || 'Perangkat Web') + (isMe ? ' (Perangkat Ini)' : '') + '</b>' +
                        '<span class="adc-live-badge">● ' + escHtml(d.status || 'Online Live') + '</span>' +
                    '</div>' +
                    '<small>' + escHtml(ipOrSess) + '</small>' +
                    '<small>Halaman: ' + escHtml(d.page || 'dashboard') + ' · Aktivitas: ' + escHtml(d.lastSeenWib || 'Baru saja') + ' WIB</small>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    var lastPresenceAt = 0;
    var lastLiveSyncAt = 0;
    var lastLiveSyncAppliedAt = 0;
    var lastChart5sAt = 0;
    var selfClientIp = '';

    var fbPresenceDb = null;
    var fbPresenceBound = false;
    function buildPresencePayload(nowMs) {
        var now = nowMs || Date.now();
        return {
            session_id: DEVICE_SESSION_ID,
            deviceId: DEVICE_SESSION_ID,
            label: detectDeviceLabel(),
            browserOs: detectDeviceLabel(),
            deviceType: detectDeviceType(),
            ip: selfClientIp || 'Online',
            status: 'Online Live',
            user: authed() ? getAuthUser() : 'Belum Login',
            page: page || 'dashboard',
            lastSeenMs: now,
            lastSeenWib: fmtTimestamp(now).slice(11, 19)
        };
    }

    function applyCloudDevicesSnapshot(fbObj) {
        var now = Date.now();
        var cloudDevs = [];
        if (fbObj && typeof fbObj === 'object') {
            Object.keys(fbObj).forEach(function (k) {
                var d = fbObj[k];
                if (!d || typeof d !== 'object') return;
                var seen = Number(d.lastSeenMs) || 0;
                if ((now - seen) <= 65000) {
                    cloudDevs.push(d);
                } else if (fbPresenceDb) {
                    try { fbPresenceDb.ref('active_devices/' + k).remove(); } catch (eRm) { }
                }
            });
        }
        cloudDevs.sort(function (a, b) {
            return (Number(b.lastSeenMs) || 0) - (Number(a.lastSeenMs) || 0);
        });
        renderActiveDevicesUI(cloudDevs);
    }

    function initFirebasePresenceRealtime() {
        if (fbPresenceBound) return;
        fbPresenceBound = true;
        try {
            if (window.firebase && typeof window.firebase.database === 'function') {
                var rtdbUrl = firebaseRtdbRoot();
                var app = (window.firebase.apps && window.firebase.apps.length)
                    ? window.firebase.app()
                    : window.firebase.initializeApp({ databaseURL: rtdbUrl });
                fbPresenceDb = app.database();

                var devRef = fbPresenceDb.ref('active_devices/' + DEVICE_SESSION_ID);
                var connRef = fbPresenceDb.ref('.info/connected');
                connRef.on('value', function (snap) {
                    if (snap && snap.val() === true) {
                        try {
                            devRef.onDisconnect().remove();
                            devRef.set(buildPresencePayload(Date.now()));
                        } catch (eSet) { }
                    }
                });

                var listRef = fbPresenceDb.ref('active_devices');
                listRef.on('value', function (snap) {
                    applyCloudDevicesSnapshot(snap ? snap.val() : null);
                });
            }
        } catch (e) { fbPresenceDb = null; }

        // Heartbeat otomatis setiap 20 detik (baik sebelum maupun sesudah login)
        sendDeviceHeartbeat();
        setInterval(function () {
            sendDeviceHeartbeat();
        }, 20000);
    }

    async function sendDeviceHeartbeat() {
        var now = Date.now();
        lastPresenceAt = now;
        var payload = buildPresencePayload(now);
        if (cam.proxyOk !== false && !selfClientIp) {
            try {
                var ipRes = await fetch(camApiBase() + '/api/client-ip', { cache: 'no-store' });
                if (ipRes.ok) {
                    var ipJ = await ipRes.json();
                    if (ipJ && ipJ.ip) { selfClientIp = ipJ.ip; payload.ip = selfClientIp; }
                }
            } catch (e) { }
        }
        if (fbPresenceDb) {
            try {
                await fbPresenceDb.ref('active_devices/' + DEVICE_SESSION_ID).set(payload);
                return;
            } catch (eSdk) { }
        }
        // Fallback REST jika SDK Firebase tidak termuat
        try {
            await fetch(presenceCloudUrl(DEVICE_SESSION_ID), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true
            });
            var fbRes = await fetch(presenceCloudUrl(), { cache: 'no-store' });
            if (fbRes.ok) {
                var fbObj = await fbRes.json();
                applyCloudDevicesSnapshot(fbObj);
            }
        } catch (e) { }
    }

    function sendDeviceOfflineBeacon() {
        try {
            if (navigator.sendBeacon && cam.proxyOk !== false) {
                var blob = new Blob([JSON.stringify({ deviceId: DEVICE_SESSION_ID })], { type: 'application/json' });
                navigator.sendBeacon(camApiBase() + '/api/devices/offline', blob);
            }
            fetch(presenceCloudUrl(DEVICE_SESSION_ID), { method: 'DELETE', keepalive: true }).catch(function () { });
        } catch (e) { }
    }

    async function syncLiveStateAcrossDevices() {
        lastLiveSyncAt = Date.now();
        var latestBk = null;
        if (cam.proxyOk !== false) {
            try {
                var res = await fetch(camApiBase() + '/api/backup', { cache: 'no-store' });
                if (res.ok) {
                    var j = await res.json();
                    if (j && j.backup) latestBk = j.backup;
                }
            } catch (e) { }
        }
        try {
            var fbRes = await fetch(backupCloudUrl(), { cache: 'no-store' });
            if (fbRes.ok) {
                var fj = await fbRes.json();
                if (fj && typeof fj === 'object') {
                    if (!latestBk || (Number(fj.savedAt) || 0) > (Number(latestBk.savedAt) || 0)) {
                        latestBk = fj;
                    }
                }
            }
        } catch (e) { }

        if (latestBk && Number(latestBk.savedAt || 0) > lastLiveSyncAppliedAt && Number(latestBk.savedAt || 0) > Number(lastBkAt || 0)) {
            lastLiveSyncAppliedAt = Number(latestBk.savedAt);
            applyRestoredBackup(latestBk, true);
            if (Array.isArray(latestBk.capturedRows) && latestBk.capturedRows.length) {
                renderPermanentCloudTable();
            }
        }
    }

    var bgWorker = null;
    function initBackgroundWorker() {
        if (bgWorker) return;
        try {
            var workerCode = 'setInterval(function(){postMessage({type:"tick",now:Date.now()});},1000);';
            var blob = new Blob([workerCode], { type: 'application/javascript' });
            var url = URL.createObjectURL(blob);
            bgWorker = new Worker(url);
            bgWorker.onmessage = function (ev) {
                var now = (ev && ev.data && ev.data.now) || Date.now();
                if (polling && page === 'dashboard') {
                    stepCloudChartPlayback1s();
                }
                if (autoSync.enabled) {
                    updateAutoSyncStatusUI();
                    if (autoSync.started && !autoSync.busy && autoSync.nextSyncAt > 0 && now >= autoSync.nextSyncAt) {
                        captureNow({ silent: true, manual: false, trigger: 'auto_10m' });
                    }
                }
                if (polling && (now - lastChart5sAt) >= 15000) {
                    lastChart5sAt = now;
                    if (page === 'dashboard' || page === 'history') {
                        loadCaptured().then(function () { renderPermanentCloudTable(); }).catch(function () { renderPermanentCloudTable(); });
                    }
                }
                if (polling && (now - lastPresenceAt) >= 7000) {
                    sendDeviceHeartbeat();
                }
                if (polling && (now - lastLiveSyncAt) >= 10000) {
                    syncLiveStateAcrossDevices();
                    syncTeamFromCloud();
                }
            };
        } catch (e) {
            setInterval(function () {
                var now = Date.now();
                if (polling && (now - lastChart5sAt) >= 5000) {
                    lastChart5sAt = now;
                    if (page === 'dashboard') renderPermanentCloudTable();
                }
                if (polling && (now - lastPresenceAt) >= 12000) sendDeviceHeartbeat();
                if (polling && (now - lastLiveSyncAt) >= 10000) {
                    syncLiveStateAcrossDevices();
                    syncTeamFromCloud();
                }
            }, 4000);
        }
    }

    /* ================= Tim Pengembang & Info Sistem (Tepat 3 Profil Sinkron Lintas Perangkat) ================= */
    var TEAM_KEY = 'selada_team_members_v1';
    var TEAM_SAVED_AT_KEY = 'selada_team_saved_at_v1';
    var DEFAULT_TEAM = [
        { id: 'm1', name: 'Anggota Tim 1', role: 'IoT Hardware & Firebase · NIM -', photo: '' },
        { id: 'm2', name: 'Anggota Tim 2', role: 'Computer Vision (CNN) · NIM -', photo: '' },
        { id: 'm3', name: 'Anggota Tim 3', role: 'Time-Series AI (LSTM) & Web · NIM -', photo: '' }
    ];
    function loadTeamMembers() {
        var saved = safeJsonGet(TEAM_KEY);
        if (Array.isArray(saved) && saved.length) return saved.slice(0, 3);
        return clone(DEFAULT_TEAM);
    }
    async function saveTeamMembers(list, skipCloud) {
        var clean3 = (Array.isArray(list) ? list : DEFAULT_TEAM).slice(0, 3);
        var ts = Date.now();
        safeJsonSet(TEAM_KEY, clean3);
        try { localStorage.setItem(TEAM_SAVED_AT_KEY, String(ts)); } catch (e) { }
        if (skipCloud) return;
        var payload = { members: clean3, savedAt: ts };
        if (cam.proxyOk !== false) {
            try {
                await fetch(camApiBase() + '/api/team', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    cache: 'no-store'
                });
            } catch (e) { }
        }
        try {
            await fetch(teamCloudUrl(), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true
            });
        } catch (e) { }
    }
    async function syncTeamFromCloud() {
        var localTs = 0;
        try { localTs = Number(localStorage.getItem(TEAM_SAVED_AT_KEY) || 0); } catch (e) { }
        var best = null;
        if (cam.proxyOk !== false) {
            try {
                var r = await fetch(camApiBase() + '/api/team', { cache: 'no-store' });
                if (r.ok) {
                    var j = await r.json();
                    if (j && Array.isArray(j.members) && j.members.length) best = j;
                }
            } catch (e) { }
        }
        try {
            var fbR = await fetch(teamCloudUrl(), { cache: 'no-store' });
            if (fbR.ok) {
                var fj = await fbR.json();
                if (fj && Array.isArray(fj.members) && fj.members.length) {
                    if (!best || Number(fj.savedAt || 0) > Number(best.savedAt || 0)) best = fj;
                }
            }
        } catch (e) { }
        if (best && Number(best.savedAt || 0) > localTs) {
            safeJsonSet(TEAM_KEY, best.members.slice(0, 3));
            try { localStorage.setItem(TEAM_SAVED_AT_KEY, String(best.savedAt)); } catch (e) { }
            renderTeamSection();
        }
    }
    function resizeTeamPhoto(file) {
        return new Promise(function (resolve) {
            var reader = new FileReader();
            reader.onload = function (ev) {
                var img = new Image();
                img.onload = function () {
                    var MAX = 180;
                    var scale = Math.min(MAX / img.width, MAX / img.height, 1);
                    var w = Math.max(1, Math.round(img.width * scale));
                    var h = Math.max(1, Math.round(img.height * scale));
                    var cv = document.createElement('canvas');
                    cv.width = w; cv.height = h;
                    cv.getContext('2d').drawImage(img, 0, 0, w, h);
                    try { resolve(cv.toDataURL('image/jpeg', 0.78)); } catch (e) { resolve(ev.target.result); }
                };
                img.onerror = function () { resolve(ev.target.result); };
                img.src = ev.target.result;
            };
            reader.readAsDataURL(file);
        });
    }
    function renderTeamSection() {
        var grid = $('#teamCardsGrid');
        if (grid) {
            var members = loadTeamMembers();
            grid.innerHTML = members.map(function (m, idx) {
                var avatar = m.photo
                    ? '<img src="' + m.photo + '" alt="' + escHtml(m.name) + '">'
                    : '<span class="team-avatar-ph" aria-hidden="true">👤</span>';
                return '<div class="team-member-card" data-member-idx="' + idx + '">' +
                    '<div class="team-avatar-wrap">' + avatar + '</div>' +
                    '<div class="team-member-meta">' +
                        '<input type="text" class="team-name-input" data-team-name="' + idx + '" value="' + escHtml(m.name) + '" aria-label="Nama anggota tim ' + (idx + 1) + '">' +
                        '<input type="text" class="team-role-input" data-team-role="' + idx + '" value="' + escHtml(m.role) + '" aria-label="Peran/NIM anggota tim ' + (idx + 1) + '">' +
                    '</div>' +
                    '<button type="button" class="btn ghost small team-photo-btn" data-team-photo="' + idx + '">📷 Unggah Foto</button>' +
                '</div>';
            }).join('');
        }
        if ($('#teamSysServerStatus')) {
            var srvOk = cam.proxyOk !== false;
            $('#teamSysServerStatus').textContent = srvOk ? 'Server: Terhubung (Python)' : 'Server: Mode Cloud/Static';
            $('#teamSysServerStatus').style.setProperty('--z', srvOk ? 'var(--ok)' : 'var(--muted)');
        }
        if ($('#teamSysFirebaseStatus')) {
            $('#teamSysFirebaseStatus').textContent = net ? 'Firebase: Terhubung' : 'Firebase: Standby / Offline';
            $('#teamSysFirebaseStatus').style.setProperty('--z', net ? 'var(--ok)' : 'var(--dry)');
        }
    }
    function initTeamSection() {
        renderTeamSection();
        var grid = $('#teamCardsGrid');
        var fileInp = $('#teamPhotoFileInput');
        var activePhotoIdx = 0;
        if (grid) {
            grid.addEventListener('change', async function (e) {
                var inpName = e.target.closest('[data-team-name]');
                if (inpName) {
                    if (isReadOnly()) { renderTeamSection(); toast('Mode User (Read-Only): Hanya Admin yang dapat mengedit profil tim.'); return; }
                    var idxN = Number(inpName.getAttribute('data-team-name'));
                    var membersN = loadTeamMembers();
                    if (membersN[idxN]) {
                        var newName = inpName.value.trim() || ('Anggota Tim ' + (idxN + 1));
                        var okN = await confirmAction('Simpan Nama Anggota Tim', 'Simpan perubahan nama menjadi "' + newName + '" dan sinkronkan ke Cloud?', { confirmText: 'Simpan', danger: false });
                        if (!okN) { renderTeamSection(); return; }
                        membersN[idxN].name = newName;
                        saveTeamMembers(membersN);
                        toast('Nama anggota tim disimpan & disinkronkan ke Cloud.');
                    }
                    return;
                }
                var inpRole = e.target.closest('[data-team-role]');
                if (inpRole) {
                    if (isReadOnly()) { renderTeamSection(); toast('Mode User (Read-Only): Hanya Admin yang dapat mengedit profil tim.'); return; }
                    var idxR = Number(inpRole.getAttribute('data-team-role'));
                    var membersR = loadTeamMembers();
                    if (membersR[idxR]) {
                        var newRole = inpRole.value.trim();
                        var okR = await confirmAction('Simpan Peran/NIM Tim', 'Simpan perubahan peran/NIM menjadi "' + newRole + '" dan sinkronkan ke Cloud?', { confirmText: 'Simpan', danger: false });
                        if (!okR) { renderTeamSection(); return; }
                        membersR[idxR].role = newRole;
                        saveTeamMembers(membersR);
                        toast('Peran/NIM anggota tim disimpan & disinkronkan ke Cloud.');
                    }
                }
            });
            grid.addEventListener('click', function (e) {
                var btn = e.target.closest('[data-team-photo]');
                if (!btn || !fileInp) return;
                if (isReadOnly()) { toast('Mode User (Read-Only): Hanya Admin yang dapat mengubah foto tim.'); return; }
                activePhotoIdx = Number(btn.getAttribute('data-team-photo')) || 0;
                fileInp.click();
            });
        }
        if (fileInp) {
            fileInp.addEventListener('change', async function () {
                var f = this.files && this.files[0];
                if (!f) return;
                if (isReadOnly()) { this.value = ''; toast('Mode User (Read-Only): Hanya Admin yang dapat mengubah foto tim.'); return; }
                var dataUrl = await resizeTeamPhoto(f);
                var members = loadTeamMembers();
                if (members[activePhotoIdx]) {
                    members[activePhotoIdx].photo = dataUrl;
                    await saveTeamMembers(members);
                    renderTeamSection();
                    toast('Foto profil anggota tim disimpan & disinkronkan lintas perangkat.');
                }
                this.value = '';
            });
        }
        if ($('#btnResetLocalCache')) {
            $('#btnResetLocalCache').addEventListener('click', async function () {
                var ok = await confirmAction('Reset Cache Lokal', 'Bersihkan seluruh cache lokal browser (kecuali sesi login) dan muat ulang halaman?');
                if (!ok) return;
                try {
                    Object.keys(localStorage).forEach(function (k) {
                        if (k.indexOf('selada') === 0 && k !== 'selada-auth-v2') {
                            localStorage.removeItem(k);
                        }
                    });
                    toast('Cache lokal browser dibersihkan. Memuat ulang...');
                    setTimeout(function () { location.reload(); }, 600);
                } catch (e) { }
            });
        }
        syncTeamFromCloud();
    }
    initTeamSection();
    initBackgroundWorker();
    initFirebasePresenceRealtime();

    /* ================= Login (2 Akun: Admin 1 & Admin 2 Editor, sinkron ke Firebase yang sama) ================= */
    var AUTH = {
        key: 'selada-auth-v2',
        roleKey: 'selada-auth-role-v2',
        userKey: 'selada-auth-user-v2',
        accounts: [
            { id: 'admin@gmail.com', pass: 'admin123', role: 'admin', label: 'admin@gmail.com' },
            { id: 'admin2@gmail.com', pass: 'admin123', role: 'admin2', label: 'admin2@gmail.com' },
            { id: 'seladakeriting', pass: 'kelompok 6', role: 'user', label: 'seladakeriting (Read-Only)' }
        ]
    };
    function getAuthRole() {
        try {
            var r = sessionStorage.getItem(AUTH.roleKey) || localStorage.getItem(AUTH.roleKey) || 'admin';
            if (r === 'admin2') return 'admin2';
            return r === 'user' ? 'user' : 'admin';
        } catch (e) { return 'admin'; }
    }
    function getAuthUser() {
        try {
            return sessionStorage.getItem(AUTH.userKey) || localStorage.getItem(AUTH.userKey) || 'admin@gmail.com';
        } catch (e) { return 'admin@gmail.com'; }
    }
    function isReadOnly() {
        return authed() && getAuthRole() === 'user';
    }
    function isAccount2() {
        return authed() && getAuthRole() === 'admin2';
    }
    var polling = false, fails = 0, lockUntil = 0;
    function authed() {
        try { if (sessionStorage.getItem(AUTH.key) === '1' || localStorage.getItem(AUTH.key) === '1') return true; } catch (e) { }
        return false;
    }
    function setAuth(on, remember, account) {
        try {
            sessionStorage.removeItem(AUTH.key); localStorage.removeItem(AUTH.key);
            sessionStorage.removeItem(AUTH.roleKey); localStorage.removeItem(AUTH.roleKey);
            sessionStorage.removeItem(AUTH.userKey); localStorage.removeItem(AUTH.userKey);
        } catch (e) { }
        if (!on) return;
        var store = remember ? localStorage : sessionStorage;
        var acc = account || AUTH.accounts[0];
        try {
            store.setItem(AUTH.key, '1');
            store.setItem(AUTH.roleKey, acc.role);
            store.setItem(AUTH.userKey, acc.label);
        } catch (e) { }
    }
    function applyRoleUiState() {
        var ro = isReadOnly();
        var a2 = isAccount2();
        document.body.classList.toggle('role-readonly', ro);
        document.body.classList.toggle('role-admin2', a2);
        document.querySelectorAll('.admin2-only').forEach(function (el) {
            el.style.display = a2 ? 'flex' : 'none';
        });
        if ($('#uemail')) $('#uemail').textContent = getAuthUser();
        ['#setPlantDate', '#setHarvestDay', '#setDry', '#setWet', '#setCamIp', '#setReportEmail', '#setReportEmail2', '#setReportEmail3', '#setUrl', '#setPeriod', '#setFetchN'].forEach(function (sel) {
            var el = $(sel);
            if (el) el.disabled = ro;
        });
        document.querySelectorAll('.team-name-input, .team-role-input').forEach(function (inp) {
            inp.readOnly = ro;
        });
    }
    async function loadSavedSnapshotFromCloud() {
        try {
            if (fbQuotaLimitedUntil > Date.now()) return false;
            var root = firebaseRtdbRoot().replace(/\/$/, '');
            var res = await fetch(root + '/kelompok6_saved_snapshot.json', { cache: 'no-store' });
            if (!res.ok) return false;
            var snap = await res.json();
            if (!snap || typeof snap !== 'object' || !snap.savedAt) return false;
            var localAt = Number(localStorage.getItem('selada_saved_snapshot_at_v1') || 0);
            if (Number(snap.savedAt) > localAt) {
                if (snap.settings && typeof snap.settings === 'object') {
                    Object.keys(snap.settings).forEach(function (k) {
                        if (k === 'rules') S.rules = Object.assign({}, S.rules || {}, snap.settings.rules || {});
                        else S[k] = snap.settings[k];
                    });
                    save();
                }
                if (Array.isArray(snap.capturedRows)) {
                    capturedRows = snap.capturedRows
                        .map(function (r) { return enrichCapturedRow(r, r && r.id); })
                        .filter(function (r) {
                            if (!r) return false;
                            var dk = rowDateKeyWib(r);
                            return dk !== '2026-12-01';
                        });
                    saveCapturedLocal();
                }
                localStorage.setItem('selada_saved_snapshot_at_v1', String(snap.savedAt));
                var msgEl = $('#saveTerbaruMsg');
                if (msgEl) {
                    msgEl.className = 'msg good';
                    msgEl.textContent = '✅ Sinkron dengan Save Terbaru (' + fmtTimestamp(snap.savedAt).slice(11, 19) + ' WIB).';
                }
                return true;
            }
        } catch (e) { }
        return false;
    }

    function unlock() {
        document.body.classList.remove('locked'); $('#login').hidden = true;
        applyRoleUiState();
        updateAutoSyncStatusUI();
        if (!polling) {
            polling = true;
            Promise.all([
                loadSavedSnapshotFromCloud().catch(function () { return false; }),
                autoRestoreIfDamaged(false).catch(function () { return false; }),
                syncStatusFromBackend().catch(function () { return autoSync.enabled; }),
                syncCamConfigFromCloud().catch(function () { })
            ])
                .then(function () { return loadCaptured(); })
                .finally(function () {
                    if (autoSync.enabled && !isReadOnly()) startAutoCaptureScheduler();
                    else stopAutoCaptureScheduler();
                    sendDeviceHeartbeat();
                    renderTeamSection();
                    applyRoleUiState();
                });
            poll();
        }
        checkLocalBackend(true);
        requestAnimationFrame(renderAll);
    }
    function lock() {
        setAuth(false);
        document.body.classList.remove('role-readonly');
        try { history.pushState(null, '', '#dashboard'); } catch (e) { }
        route('dashboard');
        if (document.body.classList.contains('nav-open') && isMobile()) setNav(false, false);
        document.body.classList.add('locked'); $('#login').hidden = false;
        $('#loginPass').value = ''; $('#loginMsg').textContent = '';
        $('#loginEmail').focus();
    }
    if ($('#loginForm')) {
        $('#loginForm').addEventListener('submit', function (e) {
            e.preventDefault();
            var msg = $('#loginMsg'), now = Date.now();
            if (now < lockUntil) { msg.textContent = 'Terlalu banyak percobaan. Coba lagi dalam ' + Math.ceil((lockUntil - now) / 1000) + ' detik.'; return; }
            var em = String($('#loginEmail').value || '').trim().toLowerCase();
            var pw = String($('#loginPass').value || '').trim();
            if (!em || !pw) { msg.textContent = 'Isi email/username dan kata sandi.'; return; }
            var matched = null;
            for (var ai = 0; ai < AUTH.accounts.length; ai++) {
                if (em === AUTH.accounts[ai].id && pw === AUTH.accounts[ai].pass) {
                    matched = AUTH.accounts[ai];
                    break;
                }
            }
            if (matched) {
                fails = 0; msg.textContent = '';
                setAuth(true, $('#loginRemember').checked, matched);
                $('#loginPass').value = '';
                unlock();
                toast('Selamat datang, ' + matched.label);
            } else {
                fails++;
                if (fails >= 5) { fails = 0; lockUntil = now + 30000; msg.textContent = 'Terlalu banyak percobaan. Coba lagi dalam 30 detik.'; }
                else msg.textContent = 'Email/username atau kata sandi salah.';
                $('#loginPass').focus(); $('#loginPass').select();
            }
        });
    }
    $('#loginEye').addEventListener('click', function () {
        var i = $('#loginPass'), show = i.type === 'password';
        i.type = show ? 'text' : 'password';
        this.textContent = show ? 'Sembunyi' : 'Tampil';
        this.setAttribute('aria-pressed', String(show));
        this.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
    });
    $('#logout').addEventListener('click', lock);
    if (authed()) unlock(); else $('#loginEmail').focus();
})();
