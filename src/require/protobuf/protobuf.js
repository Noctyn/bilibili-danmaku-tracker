const dmUtf8Decoder = new TextDecoder("utf-8");

/**
 * Read an unsigned protobuf varint (up to 10 bytes / 64-bit) within [state.pos, end).
 */
function readVarint(buf, state, end) {
    let lo = 0;
    let hi = 0;
    let shift = 0;
    while (state.pos < end && shift < 70) {
        const b = buf[state.pos++];
        if (shift < 28) {
            lo |= (b & 0x7f) << shift;
        } else if (shift === 28) {
            lo |= (b & 0x0f) << 28;
            hi |= (b & 0x70) >>> 4;
        } else if (shift < 56) {
            hi |= (b & 0x7f) << (shift - 32);
        }
        if ((b & 0x80) === 0) {
            return hi * 4294967296 + (lo >>> 0);
        }
        shift += 7;
    }
    throw new Error("Malformed protobuf varint");
}

/**
 * Skip an unused protobuf field according to its wire type.
 */
function skipField(buf, state, end, wireType) {
    if (wireType === 0) {
        readVarint(buf, state, end);
    } else if (wireType === 1) {
        state.pos = Math.min(end, state.pos + 8);
    } else if (wireType === 2) {
        const len = readVarint(buf, state, end);
        state.pos = Math.min(end, state.pos + Math.max(0, len));
    } else if (wireType === 5) {
        state.pos = Math.min(end, state.pos + 4);
    } else {
        throw new Error("Unsupported protobuf wireType: " + wireType);
    }
}

/**
 * Decode a single DmElem protobuf message in [start, end).
 */
function decodeDmItem(buf, start, end) {
    const state = { pos: start };
    const item = {
        progress: 0,
        midHash: "",
        content: "",
        ctime: 0,
        idStr: ""
    };
    while (state.pos < end) {
        const tag = readVarint(buf, state, end);
        const field = tag >>> 3;
        const wireType = tag & 7;
        if (field === 1 && wireType === 0) {
            const numId = readVarint(buf, state, end);
            if (!item.idStr && numId > 0) {
                item.idStr = String(numId);
            }
        } else if (field === 2 && wireType === 0) {
            item.progress = readVarint(buf, state, end);
        } else if (field === 6 && wireType === 2) {
            const len = readVarint(buf, state, end);
            const strEnd = Math.min(end, state.pos + Math.max(0, len));
            item.midHash = dmUtf8Decoder.decode(buf.subarray(state.pos, strEnd));
            state.pos = strEnd;
        } else if (field === 7 && wireType === 2) {
            const len = readVarint(buf, state, end);
            const strEnd = Math.min(end, state.pos + Math.max(0, len));
            item.content = dmUtf8Decoder.decode(buf.subarray(state.pos, strEnd));
            state.pos = strEnd;
        } else if (field === 8 && wireType === 0) {
            item.ctime = readVarint(buf, state, end);
        } else if (field === 12 && wireType === 2) {
            const len = readVarint(buf, state, end);
            const strEnd = Math.min(end, state.pos + Math.max(0, len));
            item.idStr = dmUtf8Decoder.decode(buf.subarray(state.pos, strEnd));
            state.pos = strEnd;
        } else {
            skipField(buf, state, end, wireType);
        }
    }
    return item;
}

/**
 * Decode Bilibili DmSegMobileReply binary payload without external protobufjs.
 */
function decodeDmSegReply(uint8) {
    if (!uint8 || typeof uint8.length !== "number" || uint8.length === 0) {
        return [];
    }
    const end = uint8.length;
    const state = { pos: 0 };
    const list = [];
    while (state.pos < end) {
        const tag = readVarint(uint8, state, end);
        const field = tag >>> 3;
        const wireType = tag & 7;
        if (field === 1 && wireType === 2) {
            const len = readVarint(uint8, state, end);
            const itemEnd = Math.min(end, state.pos + Math.max(0, len));
            list.push(decodeDmItem(uint8, state.pos, itemEnd));
            state.pos = itemEnd;
        } else {
            skipField(uint8, state, end, wireType);
        }
    }
    return list;
}
