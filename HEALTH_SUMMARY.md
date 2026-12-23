# Glute Log Home Assistant summary (experimental)

**Review branch only:** the Glute Log app changes and its JavaScript tests are saved in numbered fragments under `review/`, not yet applied to `index.html`. Join the app patch fragments in order and apply the resulting patch before testing the complete implementation. Join the test fragments into `tests/test_summary.js`. Do not merge or deploy until applied and tested end to end.

This is an opt-in, one-way summary, not a backup or a connection to an assistant. It has not been tested in a live Home Assistant installation. Test with a backup and a non-production Home Assistant instance before use.

## What it does

While Glute Log is open, it can send the latest workout date/type, weekly workout count and goal, latest sleep date/hours and today's calorie/protein totals to Home Assistant. It never sends the complete workout history or food names. Sync is disabled by default. An authenticated Home Assistant user may be able to see the resulting sensors and their recorded history; hiding a dashboard is not access control. Do not use this for information you do not want other Home Assistant users to access. The Home Assistant storage and recorder backups may also retain data. Disabling sync stops future sends but does not delete previously stored data.

The receiver accepts one source device only; a different source is rejected to avoid silent overwrites. Reconfigure the integration to clear its summary and release the source. A backup import disables syncing until explicitly re-enabled. The app must remain open for changes to be sent; check the sync status and freshness. An in-flight request may finish after turning sync off. There is no cross-device merge, automatic retry while closed, or Toqi access.

## Test installation

1. Back up your app and Home Assistant. Copy `custom_components/glute_log_health` into Home Assistant's `config/custom_components/glute_log_health` directory, restart and add **Glute Log Health Summary** in Settings > Devices & Services. A Home Assistant restart may be required for the new integration to be discovered.
2. Use an HTTPS URL for the app and Home Assistant. Existing Home Assistant CORS and a long-lived access token are needed as described in the app's Home Assistant settings. Never share a token or paste it into a chat.
3. On the originating phone, open the updated app and Home Assistant settings. Enable the summary and press **Sync summary now**. Check the reported status and resulting sensors. Log a test change and verify the timestamp and numbers update.
4. If something fails, turn syncing off. Your original app history remains on the phone; do not remove it or rely on the summary as a backup. Reconfiguring the integration clears its current summary, not historical recorder entries.

## Checks

Run `node --test tests/test_summary.js` and `python -m unittest discover -s tests -p 'test_glute_log_health.py' -v`. These include isolated tests and mocked Home Assistant imports, not a full browser or Home Assistant end-to-end test.
