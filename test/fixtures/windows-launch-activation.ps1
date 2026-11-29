param([Parameter(Mandatory = $true)][string]$SourcePath)
$ErrorActionPreference = 'Stop'

$source = [IO.File]::ReadAllText($SourcePath)
$pipeDeclaration = 'private const string PipeName = "TokenTracker.Windows.Tray.Activation";'
if (-not $source.Contains($pipeDeclaration)) {
    throw 'Cannot isolate the production pipe name for the regression test.'
}
# Exercise the production transport without contacting a user's running tray app.
$testPipe = 'TokenTracker.ActivationTest.' + [Guid]::NewGuid().ToString('N')
$source = $source.Replace($pipeDeclaration, 'private const string PipeName = "' + $testPipe + '";')
$source = "using System;`nusing System.Threading;`nusing System.Threading.Tasks;`n" + $source
$harness = @'
public static class ActivationRegression
{
    public static async Task<string> RunAsync()
    {
        using var cts = new CancellationTokenSource();
        using var delivered = new SemaphoreSlim(0);
        var activations = 0;
        SingleInstance.StartListener(
            () => { Interlocked.Increment(ref activations); delivered.Release(); },
            cts.Token);
        try
        {
            async Task SendAsync(string payload)
            {
                if (!SingleInstance.TryForwardToPrimary(payload))
                    throw new Exception("Could not forward the test payload.");
                if (!await delivered.WaitAsync(TimeSpan.FromSeconds(5)))
                    throw new Exception("The named-pipe handler did not receive the payload.");
            }

            foreach (var rejected in new[] { "tokentracker://auth?code=fixture", "tokentracker://billing-return?order=fixture", "  " })
            {
                if (!SingleInstance.TryForwardToPrimary(rejected))
                    throw new Exception("Could not write to the test pipe.");
                await SendAsync(SingleInstance.ActivateMessage);
            }
            if (activations != 3 || delivered.CurrentCount != 0)
                throw new Exception("Only activation messages may reach the running tray instance.");
            return "PASS: only activation messages reach the tray";
        }
        finally
        {
            cts.Cancel();
        }
    }
}
'@
Add-Type -TypeDefinition ($source + "`n" + $harness)
[TokenTrackerWin.ActivationRegression]::RunAsync().GetAwaiter().GetResult()
