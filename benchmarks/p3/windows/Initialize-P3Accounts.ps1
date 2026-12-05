#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding(SupportsShouldProcess)]
param()
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitProcess) { throw 'Use 64-bit Windows PowerShell.' }
$disk = [IO.DriveInfo]::new($env:SystemDrive)
Write-Host ('Free before profiles: {0:N2} GiB' -f ($disk.AvailableFreeSpace / 1GB))
if ($disk.AvailableFreeSpace -lt 10GB) { throw 'Disk floor reached.' }
$users = Get-LocalGroup -SID 'S-1-5-32-545'
$tag = 'Mana Gate local P3 benchmark'
foreach ($name in @('mana-bench','mana-grader')) {
    $user = Get-LocalUser | Where-Object Name -eq $name
    if ($user -and ($user.Description -ne $tag -or -not $user.Enabled)) {
        throw "Existing unrelated or disabled account: $name"
    }
    if (-not $user) {
        if (-not $PSCmdlet.ShouldProcess($name,'Create standard local account')) { continue }
        $secret = Read-Host "Local password for $name" -AsSecureString
        try { $user = New-LocalUser -Name $name -Password $secret -Description $tag }
        finally { $secret.Dispose() }
    }
    $groups = @(foreach ($group in Get-LocalGroup) {
        if ($user.SID.Value -in @((Get-LocalGroupMember -Group $group).SID.Value)) { $group }
    })
    if (@($groups | Where-Object { $_.SID.Value -ne $users.SID.Value }).Count) {
        throw "Unexpected group membership for $name. Review before proceeding."
    }
    if ($users.SID.Value -notin @($groups.SID.Value)) {
        if ($PSCmdlet.ShouldProcess($name,'Join local Users group')) { Add-LocalGroupMember -Group $users -Member $user }
    }
    Get-LocalGroupMember -Group $users | Where-Object { $_.SID.Value -eq $user.SID.Value } | Select-Object Name,SID
}
