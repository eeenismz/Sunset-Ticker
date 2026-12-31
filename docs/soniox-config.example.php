<?php
// Template for /var/www/sunset-ticker-private/config.php on the server (outside the web root).
// Fill it in there by hand. Never commit or upload the filled-in file.
// The folder must be writable by www-data: limits.sqlite in it holds the attempt counters, the PIN made by
// "Forgot PIN" (hashed) and the secret behind translator passes. Deleting that file brings back the PIN below
// and ends every pass.
return [
    'soniox_api_key' => '',          // from console.soniox.com
    'soniox_region' => 'us',         // 'us', 'jp' (Japan), 'eu' or 'in' (India): the region of the project the key belongs to
    'pin' => '',                     // 6 or more characters, typed once on the phone. A PIN made by "Forgot PIN" replaces it
    'max_session_seconds' => 10800,  // longest single translation session: 3 hours. Translation stops there, so keep it above the longest service
    'telegram_bot_token' => '',      // from @BotFather: the bot that sends a new PIN
    'telegram_chat_id' => '',        // the private chat (or group) that gets it
    // 'telegram_url' and 'soniox_url' exist for the tests only; leave them out.
];
