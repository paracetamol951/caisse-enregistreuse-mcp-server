// Kash returns decimal strings, including fractional quantities. Keep all arithmetic
// in scaled integers until a displayed average or percentage needs rounding.
function parts(value: string) {
    if (value.length > 128 || !/^-?\d+(?:\.\d+)?$/.test(value)) throw new RangeError('Invalid decimal');
    const [whole, fraction = ''] = value.split('.');
    return { units: BigInt(whole + fraction), scale: fraction.length };
}

function align(a: string, b: string) {
    const left = parts(a), right = parts(b);
    const scale = Math.max(2, left.scale, right.scale);
    return {
        x: left.units * 10n ** BigInt(scale - left.scale),
        y: right.units * 10n ** BigInt(scale - right.scale),
        scale,
    };
}

function format(units: bigint, scale: number) {
    const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0');
    return (units < 0n ? '-' : '') + digits.slice(0, -scale) + '.' + digits.slice(-scale);
}

function rounded(numerator: bigint, denominator: bigint) {
    const absolute = numerator < 0n ? -numerator : numerator;
    const cents = (absolute * 100n + denominator / 2n) / denominator;
    return format(numerator < 0n ? -cents : cents, 2);
}

export function compareDecimal(a: string, b: string) {
    const { x, y } = align(a, b);
    return x < y ? -1 : x > y ? 1 : 0;
}

export function subtractDecimal(a: string, b: string) {
    const { x, y, scale } = align(a, b);
    return format(x - y, scale);
}

export function addDecimal(a: string, b: string) {
    const { x, y, scale } = align(a, b);
    return format(x + y, scale);
}

export function multiplyDecimal(value: string, multiplier: number) {
    if (!Number.isSafeInteger(multiplier)) throw new RangeError('Invalid multiplier');
    const { x, scale } = align(value, '0');
    return format(x * BigInt(multiplier), scale);
}

export function divideDecimal(value: string, divisor: number) {
    if (!Number.isSafeInteger(divisor) || divisor <= 0) throw new RangeError('Invalid divisor');
    const { units, scale } = parts(value);
    return rounded(units, BigInt(divisor) * 10n ** BigInt(scale));
}

export function percentChange(current: string, previous: string) {
    const { x, y } = align(current, previous);
    return y > 0n ? rounded((x - y) * 100n, y) : null;
}

// Compare the ratios before rounding, even when both displayed averages
// round to the same amount or the displayed baseline rounds to zero.
export function averageChange(current: string, count: number, previous: string, previousCount: number) {
    if (!count || !previousCount) return { delta: null, change_percent: null };
    const { x, y, scale } = align(current, previous);
    const baseline = y * BigInt(count);
    const change = x * BigInt(previousCount) - baseline;
    return {
        delta: rounded(change, BigInt(count) * BigInt(previousCount) * 10n ** BigInt(scale)),
        change_percent: baseline > 0n ? rounded(change * 100n, baseline) : null,
    };
}
