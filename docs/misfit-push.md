# Misfit invitations

Deploy the API, dashboard and shared package together after installing dependencies and applying migration 199. Use the existing HTTPS dashboard origin in PUBLIC_DASHBOARD_URL and keep CREDENTIAL_ENCRYPTION_KEY (or the existing INTERNAL_API_TOKEN fallback, at least 32 characters) stable on every API replica. The first device lookup generates a VAPID key pair. The database stores the private key and subscriptions encrypted. Back up the keys with the database. Changing the signing key requires devices to subscribe again.

Share the dashboard's /misfit link. On iPhone or iPad, use Safari’s Share → Add to Home Screen and open Misfit there before signing in. On Android, install from the browser menu or use a supported browser directly. Sign in through Discord and turn on alerts on each device. Switch off before handing a shared device to someone else. Logging out alone does not revoke a subscription.

Administration → Port Battles → Misfit push notifications shows a sample. Port Battles → open battle → Invite Members shows the real preview. Choosing a preview language changes only the preview. The send uses the language and time zone captured at device enrollment. Turn off and back on to refresh them.

DM is the default. Choose Misfit push or both explicitly, select up to 300 members, review counts and confirm. Each channel is independent and limited to one invitation per member per battle. Push requires a subscription. An accepted request means the provider took the message. Partial means only some devices accepted it. Expired devices are removed on 404 or 410. There are no scheduled announcements or automatic retries.

For rollout, enroll two test devices on an officer’s account, preview an open battle the officer has not joined, then send push only to that officer. Verify the tap opens the requested battle. Turn one device off and repeat on another battle. Test Discord DMs independently with a consenting recipient.
