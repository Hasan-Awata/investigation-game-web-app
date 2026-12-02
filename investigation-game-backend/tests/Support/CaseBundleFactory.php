<?php

namespace Tests\Support;

use ZipArchive;

/**
 * Builds in-memory case bundle ZIPs for feature tests.
 */
class CaseBundleFactory
{
    public const VAULT_STATEMENT = "I opened the vault at ten.\n\nThe label read <sealed>.";

    /**
     * @param  array<string, mixed>  $manifest  Decoded case.json payload.
     * @param  array<string, string>  $media  Map of archive entry path => raw bytes.
     * @return string Absolute path to the generated temp ZIP.
     */
    public static function build(array $manifest, array $media = []): string
    {
        $base = tempnam(sys_get_temp_dir(), 'case_bundle_');
        $zipPath = $base.'.zip';
        @unlink($base);

        $zip = new ZipArchive;

        if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new \RuntimeException('Could not create the test case bundle.');
        }

        $zip->addFromString(
            'case.json',
            (string) json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
        );

        foreach ($media as $entry => $content) {
            $zip->addFromString($entry, $content);
        }

        $zip->close();

        return $zipPath;
    }

    /**
     * @return array<string, mixed> A minimal, valid manifest with the given overrides applied.
     */
    public static function minimalManifest(array $overrides = []): array
    {
        $manifest = [
            'format_version' => 2,
            'case' => [
                'title' => 'Factory Case',
                'story' => 'A case built by the test factory.',
                'XP_on_solve' => 100,
            ],
            'evidences' => [],
            'characters' => [],
            'investigation_requests' => [],
            'zones' => [
                [
                    'title' => 'Zone',
                    'order_index' => 1,
                    'levels' => [
                        [
                            'ref_id' => 'lvl_one',
                            'title' => 'Level',
                            'details' => 'Details',
                            'order_index' => 1,
                            'presentation_type' => 'location',
                            'nodes' => [
                                [
                                    'text' => 'Hello?',
                                    'choices' => [
                                        ['ref_id' => 'ch_one', 'text' => 'Hi.', 'outcomes' => [], 'requirements' => []],
                                    ],
                                ],
                            ],
                        ],
                    ],
                ],
            ],
        ];

        return array_replace_recursive($manifest, $overrides);
    }

    /**
     * A v4 fixture with one ordinary character in the first zone.
     *
     * @return array<string, mixed>
     */
    public static function characterManifest(array $overrides = []): array
    {
        return array_replace_recursive(self::minimalManifest([
            'format_version' => 4,
            'zones' => [['ref_id' => 'zone_one']],
            'characters' => [[
                'ref_id' => 'witness',
                'zone_ref' => 'zone_one',
                'name' => 'Witness',
                'statement' => "I was at the desk.\n\nI left at midnight.",
            ]],
        ]), $overrides);
    }

    public static function roomCharacterDiscoveryBundle(): string
    {
        $manifest = self::characterManifest([
            'case' => ['is_published' => true],
            'characters' => [
                [],
                [
                    'ref_id' => 'suspect', 'zone_ref' => 'vault', 'name' => 'Vault suspect', 'is_guilty' => true,
                    'statement' => self::VAULT_STATEMENT, 'background' => 'Worked at the vault.', 'img' => 'media/portrait.png',
                ],
                ['ref_id' => 'guard', 'zone_ref' => 'vault', 'name' => 'Vault guard',
                    'statement' => 'I worked the night shift.', 'is_guilty' => true],
            ],
            'evidences' => [
                ['ref_id' => 'logs', 'title' => 'Logs', 'evidence_type' => 'image', 'is_initial' => true],
                ['ref_id' => 'slip', 'title' => 'Slip', 'evidence_type' => 'image', 'is_initial' => true],
                ['ref_id' => 'call', 'title' => 'Vault Call', 'evidence_type' => 'image'],
            ],
            'investigation_requests' => [
                [
                    'ref_id' => 'warrant', 'request_type' => 'search_warrant',
                    'unlocks_level_ref' => 'vault_desk', 'required_evidence_refs' => ['logs', 'slip'],
                ],
                [
                    'ref_id' => 'access', 'request_type' => 'phone_records', 'unlocks_evidence_ref' => 'call',
                    'required_evidence_refs' => ['logs'], 'required_character_refs' => ['suspect'],
                ],
            ],
        ]);
        $manifest['zones'][0]['levels'][0]['is_initial'] = true;
        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'] = [
            ['text' => '10,10|Check records', 'outcomes' => ['character_updates' => [
                ['ref_id' => 'suspect', 'status' => 'deceased'],
                ['ref_id' => 'witness', 'status' => 'fled'],
            ]]],
            ['text' => '20,20|Read the ledger', 'outcomes' => ['character_updates' => [['ref_id' => 'suspect', 'is_unlocked' => true]]]],
            ['text' => '30,30|Check the list', 'outcomes' => ['character_updates' => [['ref_id' => 'suspect', 'is_unlocked' => '1']]]],
            ['text' => '40,40|Locate the vault', 'outcomes' => ['unlock_levels_refs' => ['vault_desk', 'vault_door']]],
        ];
        $manifest['zones'][] = ['ref_id' => 'vault', 'title' => 'Vault', 'order_index' => 2, 'levels' => [
            ['ref_id' => 'vault_desk', 'title' => 'Desk', 'details' => 'Search the desk.', 'order_index' => 1,
                'presentation_type' => 'location', 'required_request_ref' => 'access', 'nodes' => [['text' => 'Locked lead']]],
            ['ref_id' => 'vault_door', 'title' => 'Door', 'details' => 'Search the door.', 'order_index' => 2,
                'presentation_type' => 'location', 'required_request_ref' => 'access'],
        ]];
        $portrait = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');

        return self::build($manifest, ['media/portrait.png' => $portrait]);
    }
}
