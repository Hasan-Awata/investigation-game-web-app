<?php

namespace Tests\Feature\Admin\Concerns;

use App\Models\User;
use Illuminate\Support\Facades\DB;

trait ActsAsAdmin
{
    protected function actingAsAdmin(): User
    {
        $user = User::create([
            'name' => 'Admin Tester',
            'username' => 'admin_'.uniqid(),
            'email' => uniqid().'@test.local',
            'password' => 'secret-password',
        ]);

        // `is_admin` is intentionally guarded from mass assignment.
        $user->is_admin = true;
        $user->save();

        $token = $user->createToken('admin-test');
        $grant = bin2hex(random_bytes(32));
        DB::table('admin_grants')->insert([
            'token_id' => $token->accessToken->id,
            'digest' => hash('sha256', $grant),
            'expires_at' => now()->addMinutes(15),
        ]);
        $this->app['auth']->forgetGuards();
        $this->withToken($token->plainTextToken)->withHeader('X-Admin-Grant', $grant);

        return $user;
    }
}
