import { describe, expect, it } from 'vitest';
import { facebookLink, hideContactOn, mapsLink, phoneLink, tiktokLink, zaloLink } from './contact';

describe('zaloLink', () => {
  it('accepts common phone spellings', () => {
    expect(zaloLink('0944.90.1616')).toBe('https://zalo.me/0944901616');
    expect(zaloLink('+84 944 901 616')).toBe('https://zalo.me/0944901616');
    expect(zaloLink('84944901616')).toBe('https://zalo.me/0944901616');
  });
  it('rejects anything that is not a phone', () => {
    expect(zaloLink('')).toBeNull();
    expect(zaloLink('12345')).toBeNull();
    expect(zaloLink('javascript:alert(1)')).toBeNull();
  });
});

describe('facebookLink', () => {
  it('normalises Fanpage links', () => {
    expect(facebookLink('facebook.com/gomnguyetthu')).toBe('https://facebook.com/gomnguyetthu');
    expect(facebookLink('http://m.me/gomnguyetthu')).toBe('https://m.me/gomnguyetthu');
  });
  it('rejects other hosts and empty paths', () => {
    expect(facebookLink('https://evil.example/facebook.com')).toBeNull();
    expect(facebookLink('https://facebook.com.evil.example/x')).toBeNull();
    expect(facebookLink('https://facebook.com/')).toBeNull();
    expect(facebookLink('javascript:alert(1)')).toBeNull();
  });
});

describe('hideContactOn', () => {
  it('hides on cart, checkout, pay and the order form only', () => {
    expect(hideContactOn('/cart')).toBe(true);
    expect(hideContactOn('/checkout/abc')).toBe(true);
    expect(hideContactOn('/dat-hang')).toBe(true);
    expect(hideContactOn('/')).toBe(false);
    expect(hideContactOn('/products/binh')).toBe(false);
    expect(hideContactOn('/cartoon')).toBe(false);
  });
});

describe('tiktokLink', () => {
  it('accepts a handle or a channel link', () => {
    expect(tiktokLink('@nguyetthugom')).toBe('https://www.tiktok.com/@nguyetthugom');
    expect(tiktokLink('tiktok.com/@nguyetthugom')).toBe('https://www.tiktok.com/@nguyetthugom');
    expect(tiktokLink('https://www.tiktok.com/@nguyetthugom?lang=vi')).toBe('https://www.tiktok.com/@nguyetthugom');
  });
  it('rejects other links', () => {
    expect(tiktokLink('https://evil.example/@x')).toBeNull();
    expect(tiktokLink('https://tiktok.com.evil.example/@x')).toBeNull();
    expect(tiktokLink('nguyetthugom')).toBeNull();
    expect(tiktokLink('')).toBeNull();
  });
});

describe('phoneLink', () => {
  it('turns a phone into tel:', () => {
    expect(phoneLink('0327 009 992')).toBe('tel:0327009992');
    expect(phoneLink('+84 327 009 992')).toBe('tel:0327009992');
  });
  it('rejects non-phones', () => {
    expect(phoneLink('')).toBeNull();
    expect(phoneLink('javascript:alert(1)')).toBeNull();
  });
});

describe('mapsLink', () => {
  it('keeps Google Maps links and drops share tracking', () => {
    expect(mapsLink('https://maps.app.goo.gl/jqmDgxgn5m2cc45h9?g_st=com.x')).toBe('https://maps.app.goo.gl/jqmDgxgn5m2cc45h9');
    expect(mapsLink('google.com/maps/place/Gom')).toBe('https://google.com/maps/place/Gom');
  });
  it('rejects other hosts and non-map Google pages', () => {
    expect(mapsLink('https://evil.example/maps')).toBeNull();
    expect(mapsLink('https://maps.app.goo.gl.evil.example/x')).toBeNull();
    expect(mapsLink('https://www.google.com/search?q=x')).toBeNull();
    expect(mapsLink('javascript:alert(1)')).toBeNull();
  });
});

describe('hideContactOn lien-he', () => {
  it('hides the floating buttons on the contact page itself', () => {
    expect(hideContactOn('/lien-he')).toBe(true);
  });
});
