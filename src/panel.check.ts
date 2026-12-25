// `orca plugin check` renders the panel once per scenario, each with the worker on a fresh host.
// The fresh host has no token stored, so the first draw lands on the "paste the token" state;
// live rows, details and attachments are covered by src/panel.test.tsx with stubbed worker answers.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  default: {}
})
