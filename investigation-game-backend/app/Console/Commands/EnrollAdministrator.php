<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Services\AdminVerification;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use OTPHP\TOTP;

final class EnrollAdministrator extends Command
{
    protected $signature = 'admin:enroll {user_id}
        {--recover : Replace the authenticator and revoke the account sessions}
        {--reset-password : Set a new password during recovery}
        {--show-code-input : Allow the one-time authenticator code to be visible while typed}';

    protected $description = 'Enroll an administrator from a trusted interactive terminal';

    public function handle(): int
    {
        $user = User::query()->find($this->argument('user_id'));
        if (! $this->input->isInteractive() || ! $user?->is_admin) {
            $this->error('An interactive terminal and an existing administrator are required.');

            return self::FAILURE;
        }
        if ($this->option('recover') && $this->ask('Confirm the administrator ID') !== (string) $user->id) {
            return self::FAILURE;
        }
        $password = null;
        if ($this->option('reset-password')) {
            if (! $this->option('recover')) {
                return self::FAILURE;
            }
            $value = $this->secret('New password (12–72 bytes)');
            if (! is_string($value) || strlen($value) < 12 || strlen($value) > 72
                || str_contains($value, "\0") || $this->secret('Repeat password') !== $value) {
                $this->error('Password confirmation or length was invalid.');

                return self::FAILURE;
            }
            $password = Hash::make($value);
        }
        if (! $this->option('recover') && DB::table('admin_authenticators')->where('user_id', $user->id)->exists()) {
            $this->error('Administrator is already enrolled.');

            return self::FAILURE;
        }

        $totp = TOTP::generate();
        $this->line('Enter this setup key in your authenticator. Use six digits, SHA-1 and a 30-second period.');
        $this->line($totp->getSecret());
        $code = $this->option('show-code-input')
            ? $this->ask('Authenticator code (visible as you type)')
            : $this->secret('Authenticator code', false);
        $step = is_string($code) ? AdminVerification::matchingStep($totp, $code) : null;
        if ($step === null) {
            $this->error('The authenticator code could not be verified.');

            return self::FAILURE;
        }

        $codes = array_map(fn () => strtoupper(bin2hex(random_bytes(12))), range(1, 10));
        $saved = DB::transaction(function () use ($user, $totp, $step, $codes, $password): bool {
            $current = User::query()->lockForUpdate()->find($user->id);
            if (! $current?->is_admin || (! $this->option('recover')
                && DB::table('admin_authenticators')->where('user_id', $user->id)->exists())) {
                return false;
            }

            DB::table('admin_authenticators')->updateOrInsert(['user_id' => $user->id], [
                'secret' => Crypt::encryptString($totp->getSecret()),
                'last_step' => $step,
                'recovery_hashes' => json_encode(array_map(fn ($code) => hash('sha256', $code), $codes), JSON_THROW_ON_ERROR),
            ]);
            if ($this->option('recover')) {
                if ($password !== null) {
                    $current->password = $password;
                    $current->save();
                }
                $current->tokens()->delete();
            }

            return true;
        });

        if (! $saved) {
            return self::FAILURE;
        }
        $this->line('Store these one-use recovery codes privately:');
        foreach ($codes as $code) {
            $this->line($code);
        }

        return self::SUCCESS;
    }
}
