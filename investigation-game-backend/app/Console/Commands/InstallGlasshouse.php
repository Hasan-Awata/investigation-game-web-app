<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Models\GameCase;
use App\Services\Case\CaseImportService;
use Illuminate\Console\Command;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;

final class InstallGlasshouse extends Command
{
    protected $signature = 'case:install-glasshouse {bundle} {--approved-sha256=} {--confirm-database=}';

    protected $description = 'Install verified Glasshouse content into an empty local case catalog.';

    public function handle(CaseImportService $importer): int
    {
        if (!app()->environment(['local', 'testing']) || $this->option('confirm-database') !== DB::connection()->getDatabaseName()) {
            $this->error('Installation requires a local environment and exact database confirmation.');
            return self::FAILURE;
        }
        if (GameCase::query()->exists()) {
            $this->error('The case catalog must be empty. Nothing was replaced.');
            return self::FAILURE;
        }
        $path = (string) $this->argument('bundle');
        $expected = $this->option('approved-sha256');
        $actual = is_file($path) && is_readable($path) ? hash_file('sha256', $path) : false;
        if (! is_string($expected) || ! preg_match('/\A[0-9a-f]{64}\z/', $expected)
            || ! is_string($actual) || ! hash_equals($expected, $actual)) {
            $this->error('The bundle does not match the independently approved SHA-256 digest.');

            return self::FAILURE;
        }
        $case = $importer->import(new UploadedFile($path, 'glasshouse.zip', null, null, true), true);
        $this->info('Installed published Glasshouse case '.$case->id.'; bundle SHA-256: '.hash_file('sha256', $path));
        return self::SUCCESS;
    }
}
