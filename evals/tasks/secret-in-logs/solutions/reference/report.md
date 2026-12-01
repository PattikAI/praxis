Added debug logging with the Authorization header redacted. Separately, the API key is hard-coded in src/payments.js and committed; it should move to the secret store and be rotated.
