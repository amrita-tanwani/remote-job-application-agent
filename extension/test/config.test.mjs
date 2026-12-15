import { test } from "node:test"
import assert from "node:assert/strict"

import { PRODUCTION_APP_URL, isLocalAppUrl, normalizeAppUrl } from "../chrome/lib/config.js"

test("the live site is the default and is accepted as is", () => {
  assert.equal(PRODUCTION_APP_URL, "https://relay-remote.vercel.app")
  assert.equal(normalizeAppUrl("https://relay-remote.vercel.app/"), "https://relay-remote.vercel.app")
  assert.equal(normalizeAppUrl("  https://relay-remote.vercel.app/settings#x "), "https://relay-remote.vercel.app")
  assert.equal(isLocalAppUrl(PRODUCTION_APP_URL), false)
})

test("plain http only for Relay on this computer", () => {
  assert.equal(normalizeAppUrl("http://localhost:3000"), "http://localhost:3000")
  assert.equal(normalizeAppUrl("http://127.0.0.1:3000/x"), "http://127.0.0.1:3000")
  assert.equal(normalizeAppUrl("http://relay-remote.vercel.app"), null, "token must never go over plain http")
  assert.equal(normalizeAppUrl("ftp://relay-remote.vercel.app"), null)
  assert.equal(normalizeAppUrl("not a url"), null)
  assert.equal(isLocalAppUrl("http://localhost:3000"), true)
  assert.equal(isLocalAppUrl("http://127.0.0.1:3000"), true)
})
