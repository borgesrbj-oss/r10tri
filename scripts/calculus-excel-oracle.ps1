
param([Parameter(Mandatory)][string]$Workbook,[Parameter(Mandatory)][string]$Output)
$ErrorActionPreference='Stop'
$excel=New-Object -ComObject Excel.Application
try {
  $excel.DisplayAlerts=$false
  $excel.AutomationSecurity=3
  $book=$excel.Workbooks.Open((Resolve-Path -LiteralPath $Workbook).Path,0,$true)
  $run=$book.Worksheets.Item('TESTE DE CORRIDA')
  $ini=$book.Worksheets.Item('AVALIAÇÃO INICIAL')
  $plan=$book.Worksheets.Item('TREINOS PRONTOS')
  $motor=$book.Worksheets.Item('MOTOR V11')
  function Values($s,$address) {
    $grid=$s.Range($address).Value2
    $out=@()
    for($i=1;$i -le $grid.GetLength(0);$i++) {
      $line=@()
      for($j=1;$j -le $grid.GetLength(1);$j++){$line+=,$grid[$i,$j]}
      $out+=,$line
    }
    return ,$out
  }
  $cases=foreach($r in @(
    @{id='condicionamento'; sex='Masculino'; km=2.5; min=12; goal='Condicionamento'; weeks=8; days=@(1,3,6)},
    @{id='meia'; sex='Feminino'; km=5; min=23; goal='21 km'; weeks=12; days=@(1,3,5,7)},
    @{id='maratona'; sex='Masculino'; km=5; min=17; goal='42 km'; weeks=16; days=@(1,2,4,6,7)},
    @{id='saude'; sex='Masculino'; km=1.75; min=15; goal='Saúde'; weeks=5; days=@(2,6)}
  )) {
    $ini.Range('B7').Value2=[string]$r.sex
    $run.Range('C4').Value2='Personalizado'
    $run.Range('C5').Value2=[double]$r.km
    $run.Range('C6').Value2=[double]$r.min
    $run.Range('C7').Value2=[double]0
    $plan.Range('D11').Value2=[string]$r.goal
    $plan.Range('D12').Value2=[double]$r.weeks
    $plan.Range('D13').ClearContents() | Out-Null
    $plan.Range('G13').Formula='=DATE(2027,1,4)'
    for($k=1;$k -le 7;$k++) {
      $plan.Cells.Item(17,$k+1).Value2= $(if($r.days -contains $k){ 'Sim' }else{ 'Não' })
      $plan.Cells.Item(16,$k+1).Value2='Não'
    }
    $excel.CalculateFullRebuild()
    $calendar=Values $motor ('A30:N'+(29+$r.weeks))
    $sessions=@()
    for($c=1;$c -le [math]::Ceiling($r.weeks / 4);$c++) {
      $plan.Range('C19').Formula=[string]$c
      $excel.CalculateFullRebuild()
      for($w=0;$w -lt [math]::Min(4,$r.weeks-($c-1)*4);$w++) {
        $row=25+8*$w
        $values=Values $plan ('B'+$row+':H'+($row+1))
        $codes=Values $plan ('J'+(24+$w)+':P'+(24+$w))
        $sessions+=,@{week=($c-1)*4+$w+1;names=$values[0];km=$values[1];codes=$codes[0]}
      }
    }
    @{input=$r;vdot=$run.Range('C8').Value2;initialKm=$plan.Range('Q31').Value2;growth=$motor.Range('B21').Value2;calendar=$calendar;sessions=$sessions}
  }
  $cases | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $Output -Encoding utf8
} finally {
  if($book){$book.Close($false)}
  $excel.Quit()
}
