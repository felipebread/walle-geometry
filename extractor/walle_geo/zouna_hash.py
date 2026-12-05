"""Name hash of the Zouna engine: every object and class in a pack is identified by it.

It is a CRC-32 variant: the table is the MSB-first table for polynomial 0x04C11DB7, but it is
indexed and shifted LSB-first, with initial value 0 and no final XOR. ASCII letters are
lower-cased first, so names are case-insensitive.
"""


def _table():
    table = []
    for i in range(256):
        c = i << 24
        for _ in range(8):
            c = ((c << 1) ^ 0x04C11DB7) if c & 0x80000000 else (c << 1)
        table.append(c & 0xFFFFFFFF)
    return table


TABLE = _table()


def zouna_hash(name):
    a = 0
    for ch in name.encode("latin-1"):
        if 65 <= ch <= 90:
            ch += 32
        a = (a >> 8) ^ TABLE[(ch ^ a) & 0xFF]
    return a


def hex8(value):
    """The spelling used for hashes in level files and messages."""
    return "%08x" % value
