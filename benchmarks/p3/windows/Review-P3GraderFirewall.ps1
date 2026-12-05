#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param([switch]$Apply)
$ErrorActionPreference='Stop'
$grader=Get-LocalUser -Name mana-grader
if($grader.Description -ne 'Mana Gate local P3 benchmark'){throw 'Unexpected grader identity'}
$sddl='D:(A;;CC;;;'+$grader.SID.Value+')'
foreach($direction in 'Outbound','Inbound'){
    $name="ManaGate-P3-Grader-$direction"
    if($Apply -and $PSCmdlet.ShouldProcess($name,"Block $direction network traffic for mana-grader")){
        if(!(Get-NetFirewallRule -Name $name -PolicyStore PersistentStore -ErrorAction SilentlyContinue)){
            New-NetFirewallRule -Name $name -DisplayName $name -Direction $direction -Action Block -Profile Any -Enabled True -LocalUser $sddl -PolicyStore PersistentStore | Out-Null
        }
    }
    $rule=Get-NetFirewallRule -Name $name -PolicyStore ActiveStore -ErrorAction SilentlyContinue
    $filter=if($rule){$rule | Get-NetFirewallSecurityFilter}
    $wide=$false
    if($rule){
        $ports=$rule | Get-NetFirewallPortFilter
        $ips=$rule | Get-NetFirewallAddressFilter
        $app=$rule | Get-NetFirewallApplicationFilter
        $service=$rule | Get-NetFirewallServiceFilter
        $adapter=$rule | Get-NetFirewallInterfaceFilter
        $iface=$rule | Get-NetFirewallInterfaceTypeFilter
        $wide=(@($ports.Protocol,$ports.LocalPort,$ports.RemotePort,$ips.LocalAddress,$ips.RemoteAddress,$app.Program,$service.Service,$adapter.InterfaceAlias,$iface.InterfaceType | Where-Object {$_ -ne 'Any'}).Count -eq 0)
    }
    [pscustomobject]@{Name=$name;Account='mana-grader';UserFilter=$sddl;Active=($wide -and $null -ne $rule -and $rule.Enabled -eq 'True' -and $rule.Action -eq 'Block' -and $rule.Direction -eq $direction -and $rule.Profile -eq 'Any' -and $filter.LocalUser -eq $sddl)}
}
