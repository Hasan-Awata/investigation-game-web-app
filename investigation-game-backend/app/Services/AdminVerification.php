<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\PersonalAccessToken;
use OTPHP\TOTP;

final class AdminVerification
{
    /** @return array{grant: string, expires_at: string}|null */
    public function issue(User $actor, string $password, string $code): ?array
    {
        $token = $actor->currentAccessToken();
        if (! $token instanceof PersonalAccessToken || ! $token->exists || ! Hash::check($password, $actor->password)) {
            return null;
        }

        return DB::transaction(function () use ($actor, $token, $code): ?array {
            $user = User::query()->lockForUpdate()->find($actor->id);
            if (! $user?->is_admin || $user->password !== $actor->password
                || ! $user->tokens()->whereKey($token->id)->lockForUpdate()->first()) {
                return null;
            }
            $factor = DB::table('admin_authenticators')->where('user_id', $user->id)->first();
            if (! $factor) {
                return null;
            }

            $step = self::matchingStep(TOTP::createFromSecret(Crypt::decryptString($factor->secret)), $code);
            if ($step !== null && $step > $factor->last_step) {
                DB::table('admin_authenticators')->where('user_id', $user->id)->update(['last_step' => $step]);
            } else {
                $codeHash = hash('sha256', strtoupper(trim($code)));
                $codes = json_decode($factor->recovery_hashes, true, flags: JSON_THROW_ON_ERROR);
                $index = array_search($codeHash, $codes, true);
                if ($index === false) {
                    return null;
                }
                unset($codes[$index]);
                DB::table('admin_authenticators')->where('user_id', $user->id)
                    ->update(['recovery_hashes' => json_encode(array_values($codes), JSON_THROW_ON_ERROR)]);
            }

            $grant = bin2hex(random_bytes(32));
            $expires = now()->addMinutes(15);
            DB::table('admin_grants')->updateOrInsert(['token_id' => $token->id], [
                'digest' => hash('sha256', $grant),
                'expires_at' => $expires,
            ]);

            return ['grant' => $grant, 'expires_at' => $expires->toISOString()];
        }, 3);
    }

    public static function matchingStep(TOTP $totp, string $code): ?int
    {
        if (! preg_match('/\A[0-9]{6}\z/', $code)) {
            return null;
        }

        $step = intdiv(now()->timestamp, 30);
        foreach ([$step, $step - 1, $step + 1] as $candidate) {
            if ($totp->verify($code, $candidate * 30)) {
                return $candidate;
            }
        }

        return null;
    }
}
