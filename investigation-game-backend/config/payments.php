<?php

return [
    'enabled' => env('PAYMENTS_ENABLED', false),
    'operator_id' => env('PAYMENTS_OPERATOR_ID'),
    'telegram' => [
        'token' => env('PAYMENTS_TELEGRAM_BOT_TOKEN'),
        'chat_id' => env('PAYMENTS_TELEGRAM_CHAT_ID'),
        'frontend_origin' => env('PAYMENTS_TELEGRAM_FRONTEND_ORIGIN'),
    ],
    'provider' => 'sham_cash_manual',
    'active_receiver_version' => env('SHAM_CASH_RECEIVER_VERSION', 'v1'),
    'receivers' => [
        'v1' => [
            'id' => env('SHAM_CASH_V1_RECEIVER_ID'),
            'qr_path' => env('SHAM_CASH_V1_QR_PATH'),
        ],
    ],
];
