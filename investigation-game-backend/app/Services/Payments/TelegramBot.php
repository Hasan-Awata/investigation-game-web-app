<?php

namespace App\Services\Payments;

use Illuminate\Support\Facades\Http;
use Throwable;

final class TelegramBot
{
    /** @return array{token: string, chat: string, origin: ?string}|null */
    public function configuration(): ?array
    {
        $token = (string) config('payments.telegram.token');
        $chat = (string) config('payments.telegram.chat_id');
        $origin = rtrim((string) config('payments.telegram.frontend_origin'), '/');
        if (! preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/', $token) || ! preg_match('/\A[1-9][0-9]{0,15}\z/', $chat)
            || ! preg_match('/\Ahttps:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\z/i', $origin)
            || ! filter_var($origin, FILTER_VALIDATE_URL)) {
            return null;
        }

        if (app()->environment('local') && in_array(strtolower((string) parse_url($origin, PHP_URL_HOST)), ['localhost', '127.0.0.1'], true)) {
            $origin = null;
        }

        return ['token' => $token, 'chat' => $chat, 'origin' => $origin];
    }

    /** @return array{message?: string, reason?: string, ambiguous?: bool, delay?: int} */
    public function publish(string $token, string $chat, ?string $message, array $content): array
    {
        $method = $message === null ? 'sendMessage' : 'editMessageText';
        $payload = $content + ['chat_id' => $chat, 'link_preview_options' => ['is_disabled' => true]];
        $payload += $message === null ? ['protect_content' => true] : ['message_id' => (int) $message];
        if ($message === null && ($payload['reply_markup']['inline_keyboard'] ?? null) === []) {
            unset($payload['reply_markup']);
        }
        try {
            $response = Http::withoutRedirecting()->connectTimeout(3)->timeout(8)
                ->post("https://api.telegram.org/bot{$token}/{$method}", $payload);
        } catch (Throwable) {
            // HTTP exceptions can contain the bot token or the message body.
            return ['reason' => 'response_lost', 'ambiguous' => $message === null, 'delay' => 30];
        }
        $data = $response->json();
        if ($response->successful() && ($data['ok'] ?? null) === true
            && (string) ($data['result']['chat']['id'] ?? '') === $chat
            && ($data['result']['chat']['type'] ?? null) === 'private') {
            $returned = (string) ($data['result']['message_id'] ?? '');
            if (preg_match('/\A[1-9][0-9]{0,9}\z/', $returned) && ($message === null || $returned === $message)) {
                return ['message' => $returned];
            }
        }
        if (($data['ok'] ?? null) === false && ($data['error_code'] ?? null) === $response->status()) {
            if ($response->tooManyRequests()) {
                $retryAfter = (int) ($data['parameters']['retry_after'] ?? 30);

                return ['reason' => 'rate_limited'] + ($retryAfter <= 3600 ? ['delay' => max(1, $retryAfter)] : []);
            }
            if ($response->badRequest() && $message !== null) {
                $description = (string) ($data['description'] ?? '');
                if (str_starts_with($description, 'Bad Request: message is not modified')) {
                    return ['message' => $message];
                }
                if ($description === 'Bad Request: message to edit not found') {
                    return ['reason' => 'message_missing'];
                }
            }
            if (in_array($response->status(), [400, 401, 403, 404], true)) {
                return ['reason' => 'rejected'];
            }
        }

        return ['reason' => 'response_lost', 'ambiguous' => $message === null, 'delay' => 30];
    }
}
