let _crc32_cracker = null;
const _uhashCache = new Map();

/**
 * Build a rainbow-table CRC32 cracker for reversing Bilibili danmaku midHash to numeric UIDs.
 */
function make_crc32_cracker() {
    const POLY = 0xedb88320;
    const crc32_table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let crc = i;
        for (let j = 0; j < 8; j++) {
            crc = (crc & 1) ? ((crc >>> 1) ^ POLY) >>> 0 : (crc >>> 1);
        }
        crc32_table[i] = crc;
    }

    function update_crc(by, crc) {
        return ((crc >>> 8) ^ crc32_table[(crc & 0xff) ^ by]) >>> 0;
    }

    const rainbow_0 = new Uint32Array(100000);
    for (let i = 1; i < 100000; i++) {
        rainbow_0[i] = update_crc(i % 10, rainbow_0[(i / 10) | 0]);
    }

    const rainbow_1 = new Uint32Array(100000);
    for (let i = 0; i < 100000; i++) {
        let crc = rainbow_0[i];
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        rainbow_1[i] = crc;
    }

    const rainbow_pos = new Uint32Array(65537);
    const rainbow_hash = new Uint32Array(200000);
    for (let i = 0; i < rainbow_0.length; i++) {
        rainbow_pos[rainbow_0[i] >>> 16]++;
    }
    for (let i = 1; i <= 65536; i++) {
        rainbow_pos[i] += rainbow_pos[i - 1];
    }
    for (let i = 0; i < rainbow_0.length; i++) {
        const po = --rainbow_pos[rainbow_0[i] >>> 16];
        rainbow_hash[po << 1] = rainbow_0[i];
        rainbow_hash[(po << 1) | 1] = i;
    }

    function crack(maincrc, max_digit) {
        const results = [];
        maincrc = (~maincrc) >>> 0;
        let basecrc = 0xffffffff;
        for (let ndigits = 1; ndigits <= max_digit; ndigits++) {
            basecrc = update_crc(0x30, basecrc);
            if (ndigits < 6) {
                const first_uid = Math.pow(10, ndigits - 1);
                const last_uid = Math.pow(10, ndigits);
                for (let uid = first_uid; uid < last_uid; uid++) {
                    if (maincrc === ((basecrc ^ rainbow_0[uid]) >>> 0)) {
                        results.push(uid);
                    }
                }
            } else {
                const first_prefix = Math.pow(10, ndigits - 6);
                const last_prefix = Math.pow(10, ndigits - 5);
                for (let prefix = first_prefix; prefix < last_prefix; prefix++) {
                    const rem = (maincrc ^ basecrc ^ rainbow_1[prefix]) >>> 0;
                    const bucket = rem >>> 16;
                    const first = rainbow_pos[bucket];
                    const last = rainbow_pos[bucket + 1];
                    for (let j = first; j < last; j++) {
                        if (rainbow_hash[j << 1] === rem) {
                            results.push(prefix * 100000 + rainbow_hash[(j << 1) | 1]);
                        }
                    }
                }
            }
        }
        return results;
    }

    return {
        crack: crack
    };
}

/**
 * Reverse a CRC32 midHash hex string to candidate numeric UIDs up to max_digit digits.
 */
function uhash2uid(uidhash, max_digit = 10) {
    if (typeof uidhash !== "string") {
        return [];
    }
    const normalized = uidhash.trim().toLowerCase();
    if (!/^[0-9a-f]{1,8}$/.test(normalized)) {
        return [];
    }
    const cacheKey = `${normalized}:${max_digit}`;
    if (_uhashCache.has(cacheKey)) {
        return _uhashCache.get(cacheKey).slice();
    }
    const parsed = parseInt(normalized, 16);
    if (Number.isNaN(parsed)) {
        return [];
    }
    if (!_crc32_cracker) {
        _crc32_cracker = make_crc32_cracker();
    }
    const result = _crc32_cracker.crack(parsed, max_digit);
    _uhashCache.set(cacheKey, result);
    return result.slice();
}
