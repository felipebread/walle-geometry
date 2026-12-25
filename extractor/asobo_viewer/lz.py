"""Decoder for the LZ scheme used by compressed objects in a pack.

    u32 decompressed_size   little-endian
    u32 compressed_size     little-endian, counts these 8 bytes too
    repeat until decompressed_size bytes are written:
        u32 flags           BIG-endian; the low 2 bits are s
        30 items, one per flag bit from bit 31 down to bit 2:
            0 -> copy one literal byte
            1 -> u16 v, big-endian: length = (v >> (14 - s)) + 3,
                 distance = (v & (0x3fff >> s)) + 1; copy from the output, byte by byte,
                 so a copy may overlap what it writes
"""
import struct


class LzError(ValueError):
    pass


def decompress(buf):
    if len(buf) < 8:
        raise LzError("compressed stream shorter than its header")
    size, stored = struct.unpack_from("<II", buf, 0)
    if stored > len(buf):
        raise LzError("compressed stream is truncated")
    src = memoryview(buf)
    out = bytearray()
    i = 8
    try:
        while len(out) < size:
            flags = (src[i] << 24) | (src[i + 1] << 16) | (src[i + 2] << 8) | src[i + 3]
            i += 4
            if not flags >> 2:  # 30 literals in a row: common in vertex data
                n = min(30, size - len(out))
                out += src[i:i + n]
                i += n
                continue
            s = flags & 3
            shift = 14 - s
            mask = 0x3FFF >> s
            for _ in range(30):
                if flags & 0x80000000:
                    v = (src[i] << 8) | src[i + 1]
                    i += 2
                    length = (v >> shift) + 3
                    distance = (v & mask) + 1
                    start = len(out) - distance
                    if start < 0:
                        raise LzError("back-reference before the start of the output")
                    if distance >= length:
                        out += out[start:start + length]
                    else:
                        for k in range(length):
                            out.append(out[start + k])
                else:
                    out.append(src[i])
                    i += 1
                if len(out) >= size:
                    break
                flags = (flags << 1) & 0xFFFFFFFF
    except IndexError:
        raise LzError("compressed stream ends early")
    if len(out) != size or i > stored:
        raise LzError("compressed stream does not match its header")
    return bytes(out)
