# Prints one new JWT signing secret.
# The secret is only on the screen. This file does not store it.
# Put the printed line in Railway as JWT_SECRET. Do not commit it.

$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 32
$rng.GetBytes($bytes)
[Convert]::ToBase64String($bytes)
