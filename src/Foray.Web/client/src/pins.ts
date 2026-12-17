import * as api from './api';
import { art } from './art';
import { $, el, toast } from './dom';
import { icon } from './icons';
import { PIN_ICON } from './map';

const KIND_LABEL: Record<string, string> = { spot: 'Favorite', mushroom: 'Mushrooms', berry: 'Berries', view: 'View', parking: 'Parking', camp: 'Camp' };
const words = (error: unknown) => (error instanceof api.Problem ? error.message : 'Something went wrong. Try again.');

/** The small form for a new pin, or for changing one. */
export function pinForm(start: api.PinFields, save: (p: api.PinFields) => Promise<void>, cancel: () => void): HTMLElement {
  const name = el('input', { type: 'text', maxlength: '80', required: '', value: start.name, 'aria-label': 'Name', placeholder: 'Name' });
  const note = el('textarea', { rows: '2', maxlength: '1000', 'aria-label': 'Note', placeholder: 'Note (optional)' });
  note.value = start.note;
  const problem = el('p', { class: 'problem-text', role: 'alert' });
  const button = el('button', { type: 'submit', class: 'primary' }, 'Save pin');
  const kinds = el('fieldset', { class: 'pin-kinds' }, el('legend', { class: 'sr' }, 'Icon'), ...Object.entries(KIND_LABEL).map(([kind, text]) =>
    el('label', { title: text }, el('input', { type: 'radio', name: 'pin-kind', value: kind, 'aria-label': text, ...(kind === start.kind && { checked: '' }) }), el('span', {}, icon(PIN_ICON[kind])))));
  return el('form', { class: 'pin-form', submit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    const kind = kinds.querySelector<HTMLInputElement>('input:checked')!.value;
    try { await save({ lat: start.lat, lon: start.lon, name: name.value.trim() || KIND_LABEL[kind], note: note.value, kind }); }
    catch (error) { problem.textContent = words(error); button.disabled = false; }
  } }, kinds, name, note, problem, el('div', { class: 'actions' }, button, el('button', { type: 'button', click: cancel }, 'Cancel')));
}

/** Saved pins and who they belong to. */
export class Pins {
  private me: api.Me = { user: null, pins: [] };
  constructor(private options: { changed(pins: api.Pin[]): void; go(pin: api.Pin): void }) {
    $('account').addEventListener('click', () => this.account());
    this.draw();
  }

  async load() {
    try { this.me = await api.me(); } catch { /* the map is still useful without pins */ }
    this.draw();
  }

  async add(fields: api.PinFields) {
    const pin = await api.addPin(fields);
    this.me.pins = [pin, ...this.me.pins];
    this.draw();
    toast(`Saved “${pin.name}”.`);
  }

  async change(id: number, fields: api.PinFields) {
    const pin = await api.changePin(id, fields);
    this.me.pins = this.me.pins.map((p) => (p.id === id ? pin : p));
    this.draw();
  }

  async remove(pin: api.Pin) {
    try { await api.removePin(pin.id); } catch (error) { return toast(words(error)); }
    this.me.pins = this.me.pins.filter((p) => p.id !== pin.id);
    this.draw();
    toast(`Removed “${pin.name}”.`, { label: 'Undo', run: () => void this.add(pin).catch((e) => toast(words(e))) });
  }

  private draw() {
    const { user, pins } = this.me, account = $('account');
    account.replaceChildren(user ? el('b', {}, user[0].toUpperCase()) : icon('person'), el('span', {}, user ?? 'Sign in'));
    account.setAttribute('aria-label', user ? `Account: ${user}` : 'Sign in');
    account.classList.toggle('in', !!user);
    $('pins-panel').replaceChildren(
      pins.length ? el('ul', { class: 'pins' }, ...pins.map((p) => el('li', {},
        el('button', { type: 'button', class: 'go', click: () => this.options.go(p) }, el('span', { class: 'badge' }, icon(PIN_ICON[p.kind] ?? 'spot')), el('span', {}, el('strong', {}, p.name), p.note && el('small', {}, p.note))),
        el('button', { type: 'button', class: 'plain', 'aria-label': `Remove ${p.name}`, click: () => void this.remove(p) }, icon('close')))))
        : el('div', { class: 'empty' }, art('leaf'), el('h3', {}, 'No pins yet'), el('p', {}, 'Found a good spot? Right-click the map, or press and hold on a phone, and choose “Save a pin”.')),
      user ? el('p', { class: 'hint' }, `Saved to ${user}'s account.`)
        : el('div', { class: 'aside' }, el('p', {}, 'Pins are tied to this browser by a cookie. Sign in to use them on your other devices.'), el('button', { type: 'button', click: () => this.account() }, 'Sign in or create an account')));
    this.options.changed(pins);
  }

  // Sign in, sign up and sign out, in one dialog -------------------------------------------------------

  private account(isNew = false) {
    const box = $<HTMLDialogElement>('account-box');
    box.replaceChildren(this.me.user ? this.signedIn(box, this.me.user) : this.signInForm(box, isNew));
    if (!box.open) box.showModal();
  }

  private header(box: HTMLDialogElement, title: string) {
    return el('header', {}, el('h2', { id: 'account-title' }, title), el('button', { type: 'button', class: 'plain', 'aria-label': 'Close', click: () => box.close() }, icon('close')));
  }

  private signInForm(box: HTMLDialogElement, isNew: boolean) {
    const name = el('input', { type: 'text', name: 'username', autocomplete: 'username', required: '', maxlength: '32', autocapitalize: 'none', spellcheck: 'false', autofocus: '' });
    const password = el('input', { type: 'password', name: 'password', autocomplete: isNew ? 'new-password' : 'current-password', required: '', maxlength: '256' });
    const reveal = el('button', { type: 'button', class: 'reveal', 'aria-pressed': 'false', click: () => {
      const show = password.type === 'password';
      password.type = show ? 'text' : 'password';
      reveal.textContent = show ? 'Hide' : 'Show';
      reveal.setAttribute('aria-pressed', String(show));
    } }, 'Show');
    const problem = el('p', { class: 'problem-text', role: 'alert' }), submit = el('button', { type: 'submit', class: 'primary' }, isNew ? 'Create account' : 'Sign in');
    return el('form', { submit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      problem.textContent = '';
      try {
        this.me = await api.signIn(name.value, password.value, isNew);
        box.close();
        this.draw();
        toast(isNew ? `Account created. Your pins are saved to ${this.me.user}.` : `Signed in as ${this.me.user}.`);
      } catch (error) { problem.textContent = words(error); }
      submit.disabled = false;
    } }, this.header(box, isNew ? 'Create an account' : 'Sign in'),
      el('p', { class: 'hint' }, 'An account only does one thing: it keeps your pins with you on any device.'),
      el('label', {}, 'Username', name, isNew && el('small', {}, '3 to 32 letters, numbers, dots, dashes or underscores')),
      el('label', {}, 'Password', el('span', { class: 'with-reveal' }, password, reveal), isNew && el('small', {}, "At least 8 characters with a letter and a number. Foray doesn't ask for your email, so a lost password can't be reset.")),
      problem, submit,
      el('p', { class: 'swap' }, isNew ? 'Already have an account? ' : 'New here? ', el('button', { type: 'button', click: () => this.account(!isNew) }, isNew ? 'Sign in' : 'Create an account')));
  }

  private signedIn(box: HTMLDialogElement, user: string) {
    const password = el('input', { type: 'password', autocomplete: 'current-password', required: '', maxlength: '256' }), problem = el('p', { class: 'problem-text', role: 'alert' });
    const leave = async (work: Promise<unknown>, said: string) => {
      try { await work; } catch (error) { problem.textContent = words(error); return; }
      box.close();
      this.me = { user: null, pins: [] };
      this.draw();
      toast(said);
    };
    return el('div', {}, this.header(box, user), el('p', {}, `${this.me.pins.length} ${this.me.pins.length === 1 ? 'pin' : 'pins'} saved to this account.`),
      el('button', { type: 'button', class: 'primary', click: () => void leave(api.signOut(), "You're signed out.") }, 'Sign out'),
      el('details', {}, el('summary', {}, 'Delete this account'),
        el('form', { submit: (e) => { e.preventDefault(); void leave(api.deleteAccount(password.value), 'Your account and its pins are deleted.'); } },
          el('p', { class: 'hint' }, "This deletes your account and every pin in it. It can't be undone."),
          el('label', {}, 'Password', password), problem, el('button', { type: 'submit', class: 'danger' }, 'Delete my account'))));
  }
}
