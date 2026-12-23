import { insideSriLanka, locationRefusal } from './sri-lanka-location';

describe('locationRefusal', () => {
  it('accepts both empty, or a point inside Sri Lanka', () => {
    expect(locationRefusal(null, null)).toBeNull();
    expect(locationRefusal(6.876361, 79.902)).toBeNull();
    // the box edges count as inside
    expect(locationRefusal(5.85, 79.5)).toBeNull();
    expect(locationRefusal(9.9, 81.95)).toBeNull();
  });

  it('wants both numbers or neither', () => {
    expect(locationRefusal(6.9, null)).toBe(
      'Enter both latitude and longitude, or leave both empty.',
    );
    expect(locationRefusal(null, 80.7)).toBe(
      'Enter both latitude and longitude, or leave both empty.',
    );
  });

  it('refuses numbers that are not finite', () => {
    expect(locationRefusal(Number.NaN, 80)).toBe(
      'Latitude and longitude must be numbers.',
    );
    expect(locationRefusal(7, Infinity)).toBe(
      'Latitude and longitude must be numbers.',
    );
  });

  it('refuses a point outside Sri Lanka, with the bounds in the message', () => {
    const why = locationRefusal(13.08, 80.27); // Chennai
    expect(why).toMatch(
      /^That point is outside Sri Lanka \(latitude 5\.85–9\.9/,
    );
    expect(why).not.toMatch(/swapped/);
  });

  it('says when latitude and longitude look swapped', () => {
    expect(locationRefusal(79.902, 6.876361)).toMatch(
      /outside Sri Lanka.*It looks like latitude and longitude are swapped\.$/,
    );
  });

  it('insideSriLanka is the box test alone', () => {
    expect(insideSriLanka(6.9, 80.7)).toBe(true);
    expect(insideSriLanka(80.7, 6.9)).toBe(false);
    expect(insideSriLanka(-6.9, 80.7)).toBe(false);
  });
});
